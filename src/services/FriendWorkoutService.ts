import mongoose from 'mongoose';

import Exercise, { IExercise } from '../models/Exercise';
import Workout, { IWorkoutExercise } from '../models/Workout';
import { assertFriend } from './FriendSessionService';
import { createWorkoutCopy } from './WorkoutService';

// Las rutinas de una amiga: verlas y copiarlas. Igual que con sus entrenamientos, si no son amigas
// es un 404 sin decir si ese usuario o esa rutina existen.

type Item = Omit<IWorkoutExercise, 'exercise'> & { exercise: (IExercise & { _id: mongoose.Types.ObjectId }) | null };

// Los ejercicios que ya no estan en el catalogo (borrados) no se enseñan ni se copian, como en las plantillas
const activeItems = (items: unknown) => (items as Item[]).filter((item) => item.exercise && !item.exercise.isDeleted);

export const listWorkouts = async (userId: string, friendId: string) => {

    const friend = await assertFriend(userId, friendId);
    const workouts = await Workout.find({ owner: friendId, isDeleted: false }).sort({ name: 1 }).populate('exercises.exercise');

    // Campo a campo: lo que se añada despues a la rutina no lo ve la amiga sin querer
    return {
        friend,
        workouts: workouts.map(({ _id, name, description, days, exercises }) => ({ _id, name, description, days, exercises: activeItems(exercises) }))
    };
};

// El id del ejercicio que usara la copia. Los propios de la amiga son privados (no podria editar la rutina
// ni apuntar entrenamientos con ellos), asi que se guardan como mios; si ya tengo uno con ese nombre, vale ese
const ownExerciseId = async (userId: string, exercise: NonNullable<Item['exercise']>): Promise<mongoose.Types.ObjectId> => {

    if (!exercise.owner) {
        return exercise._id;
    }

    const { name, nameEn, nameCa, category, muscle, equipment, met, instructions, instructionsEn, instructionsCa, mediaUrl, mediaType } = exercise;

    const mine = await Exercise.findOneAndUpdate(
        { name, owner: userId, isDeleted: false },
        { $setOnInsert: { nameEn, nameCa, category, muscle, equipment, met, instructions, instructionsEn, instructionsCa, mediaUrl, mediaType, source: 'manual' } },
        { upsert: true, new: true }
    );

    return mine._id as mongoose.Types.ObjectId;
};

export const copyWorkout = async (userId: string, friendId: string, workoutId: string) => {

    await assertFriend(userId, friendId);

    const workout = await Workout.findOne({ _id: workoutId, owner: friendId, isDeleted: false }).populate('exercises.exercise');

    if (!workout) {
        throw Object.assign(new Error('not found'), { status: 404 });
    }

    const exercises: IWorkoutExercise[] = [];

    for (const { exercise, sets, reps, supersetGroup } of activeItems(workout.exercises)) {
        exercises.push({ exercise: await ownExerciseId(userId, exercise!), sets, reps, supersetGroup });
    }

    return createWorkoutCopy(userId, { name: workout.name, description: workout.description, exercises });
};

export default { listWorkouts, copyWorkout };
