import { NextFunction, Request, Response } from 'express';
import GroupService from '../services/GroupService';

// Controladores de grupos (/users/me/groups). El usuario siempre sale del token (req.user.id)

const createGroup = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const group = await GroupService.createGroup(req.body, req.user!.id);

        res.status(201).json({ group });
    } catch (error) {
        next(error);
    }
};

const listGroups = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await GroupService.listGroups(req.user!.id);

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};


const getGroup = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const group = await GroupService.getGroup(req.params.groupId, req.user!.id);

        if (group) {
            res.status(200).json({ group });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

const deleteGroup = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const group = await GroupService.deleteGroup(req.params.groupId, req.user!.id);

        if (group) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

const inviteUser = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const group = await GroupService.inviteUser(req.params.groupId, req.user!.id, req.body.username);

        res.status(201).json({ group });
    } catch (error) {
        next(error);
    }
};

const acceptInvitation = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const group = await GroupService.acceptInvitation(req.params.groupId, req.user!.id);

        if (group) {
            res.status(200).json({ group });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

const rejectInvitation = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const group = await GroupService.rejectInvitation(req.params.groupId, req.user!.id);

        if (group) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

const removeMember = async (req: Request<{ groupId: string; memberId: string }>, res: Response, next: NextFunction) => {
    try {
        const group = await GroupService.removeMember(req.params.groupId, req.user!.id, req.params.memberId);

        if (group) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};




const listMessages = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const messages = await GroupService.listMessages(req.params.groupId, req.user!.id);

        res.status(200).json({ messages });
    } catch (error) {
        next(error);
    }
};

const sendMessage = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const message = await GroupService.sendMessage(req.params.groupId, req.user!.id, req.body.text);

        res.status(201).json({ message });
    } catch (error) {
        next(error);
    }
};

const getGroupStats = async (req: Request<{ groupId: string }>, res: Response, next: NextFunction) => {
    try {
        const { days } = res.locals.query as { days: number };
        const stats = await GroupService.getGroupStats(req.params.groupId, req.user!.id, days);

        res.status(200).json({ stats });
    } catch (error) {
        next(error);
    }
};

export default { createGroup, listGroups, getGroup, deleteGroup, inviteUser, acceptInvitation, rejectInvitation, removeMember, listMessages, sendMessage, getGroupStats };
