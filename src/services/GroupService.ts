import Group from '../models/Group';
import GroupMessage from '../models/GroupMessage';
import User from '../models/User';
import Workout from '../models/Workout';
import { EXERCISE_CATEGORIES } from '../models/Exercise';
import { getPeriodMuscles } from './ProgressService';
import { emitToUser } from '../socket';

// Errores con status: el ErrorHandler los convierte en la respuesta
const notFound = () => Object.assign(new Error('not found'), { status: 404 });
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });
const unprocessable = (message: string) => Object.assign(new Error(message), { status: 422 });

const PERSON = 'name username';

const DAY = 24 * 60 * 60 * 1000;

export const createGroup = async (data: { name: string; date?: Date; workout?: string }, ownerId: string) => {

    // Si se elige una rutina para el grupo, tiene que ser una rutina suya (si no, 422)
    if (data.workout) {
        const isMine = await Workout.exists({ _id: data.workout, owner: ownerId, isDeleted: false });

        if (!isMine) {
            throw unprocessable('Esa rutina no es tuya');
        }
    }

    return Group.create({ name: data.name, date: data.date, workout: data.workout, owner: ownerId, members: [ownerId], invited: [] });

};

export const listGroups = async (userId: string) => {

    const groups = await Group.find({ members: userId }).sort({ createdAt: -1 }).populate('owner', PERSON);
    const invitations = await Group.find({ invited: userId }).sort({ createdAt: -1 }).populate('owner', PERSON);

    return { groups, invitations };

};


export const getGroup = (groupId: string, userId: string) => {
    return Group.findOne({ _id: groupId, members: userId })
        .populate('owner members invited', PERSON)
        // La rutina del grupo, con el nombre de cada ejercicio
        .populate({ path: 'workout', select: 'name exercises', populate: { path: 'exercises.exercise', select: 'name' } });
};

export const deleteGroup = async (groupId: string, ownerId: string) => {

    const group = await Group.findOneAndDelete({ _id: groupId, owner: ownerId });

    if (group) {
        await GroupMessage.deleteMany({ group: group._id });
    }

    return group;

};

export const inviteUser = async (groupId: string, ownerId: string, username: string) => {

    const group = await Group.findOne({ _id: groupId, owner: ownerId });

    if (!group) {
        throw notFound();
    }

    // la @ del principio no forma parte del nombre (igual que en amigos)
    const user = await User.findOne({ username: username.trim().replace(/^@/, '').toLowerCase(), isDeleted: false });

    if (!user) {
        throw notFound();
    }

    if (user.id === ownerId) {
        throw unprocessable('No puedes invitarte a ti mismo');
    }

    const isMember = group.members.some((member) => member.equals(user._id));
    const isInvited = group.invited.some((invited) => invited.equals(user._id));

    if (isMember || isInvited) {
        throw conflict('Esa persona ya está en el grupo o ya está invitada');
    }

    const updated = await Group.findByIdAndUpdate(group._id, { $push: { invited: user._id } }, { new: true });

    emitToUser(user.id, 'group:invitation', { groupId: group._id, name: group.name });

    return updated;

};


export const acceptInvitation = (groupId: string, userId: string) => {
    return Group.findOneAndUpdate(
        { _id: groupId, invited: userId },
        { $pull: { invited: userId }, $addToSet: { members: userId } },
        { new: true }
    );
};

export const rejectInvitation = (groupId: string, userId: string) => {
    return Group.findOneAndUpdate({ _id: groupId, invited: userId }, { $pull: { invited: userId } }, { new: true });
};

// TODO: mirar si un miembro normal deberia poder salirse del grupo el solo
export const removeMember = (groupId: string, ownerId: string, memberId: string) => {

    if (memberId === ownerId) {
        throw unprocessable('El propietario no puede salir de su grupo, tiene que borrarlo');
    }

    return Group.findOneAndUpdate(
        { _id: groupId, owner: ownerId, members: memberId },
        { $pull: { members: memberId } },
        { new: true }
    );

};

export const listMessages = async (groupId: string, userId: string) => {

    const group = await Group.exists({ _id: groupId, members: userId });

    if (!group) {
        throw notFound();
    }

    const messages = await GroupMessage.find({ group: groupId }).sort({ createdAt: -1 }).limit(50).populate('author', PERSON);

    // los pedimos del mas nuevo al mas antiguo para coger los utlimos y luego les damos la vuelta
    return messages.reverse();

};

export const sendMessage = async (groupId: string, userId: string, text: string) => {

    const group = await Group.findOne({ _id: groupId, members: userId });

    if (!group) {
        throw notFound();
    }

    const message = await GroupMessage.create({ group: group._id, author: userId, text });
    await message.populate('author', PERSON);

    // cada miembro lo recibe en su sala
    for (const member of group.members) {
        emitToUser(member.toString(), 'group:message', message);
    }

    return message;

};





export const getGroupStats = async (groupId: string, userId: string, days: number) => {

    const group = await Group.findOne({ _id: groupId, members: userId });

    if (!group) {
        throw notFound();
    }

    const to = new Date();
    const from = new Date(to.getTime() - days * DAY);

    // El "to" no se incluye, asi que se suma 1 ms (igual que en compareMuscles)
    const end = new Date(to.getTime() + 1);

    const totals: Record<string, number> = {};
    for (const category of EXERCISE_CATEGORIES) {
        totals[category] = 0;
    }

    const members = [];

    for (const memberId of group.members) {

        const member = await User.findById(memberId).select('name');

        const period = await getPeriodMuscles(memberId.toString(), from, end);

        let volume = 0;

        for (const muscle of period.groups) {
            totals[muscle.category] += muscle.volume;
            volume += muscle.volume;
        }

        members.push({ _id: memberId, name: member ? member.name : '', volume });

    }

    return {
        days,
        muscles: EXERCISE_CATEGORIES.map((category) => ({ category, volume: totals[category] })),
        members
    };

};

export default {
    createGroup,
    listGroups,
    getGroup,
    deleteGroup,
    inviteUser,
    acceptInvitation,
    rejectInvitation,
    removeMember,
    listMessages,
    sendMessage,
    getGroupStats
};
