import { NextFunction, Request, Response } from 'express';
import ExercisePhotoService from '../services/ExercisePhotoService';
import ExerciseService from '../services/ExerciseService';

const listMyExercises = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const exercises = await ExerciseService.listMyExercises(req.user!.id);
        res.status(200).json({ exercises });
    } catch (error) {
        next(error);
    }
};

const createMyExercise = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.createMyExercise(req.body, req.user!.id);
        res.status(201).json({ exercise });
    } catch (error) {
        next(error);
    }
};

// Propone ejercicios a partir de una foto, sin guardar nada (ni la foto)
const suggestFromPhoto = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await ExercisePhotoService.suggestExercisesFromPhoto(req.file!);
        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

export default { listMyExercises, createMyExercise, suggestFromPhoto };
