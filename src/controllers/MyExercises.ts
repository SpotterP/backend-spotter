import { NextFunction, Request, Response } from 'express';
import ExercisePhotoService from '../services/ExercisePhotoService';
import ExerciseService from '../services/ExerciseService';
import ExerciseImageService from '../services/ExerciseImageService';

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

// Genera la imagen del ejercicio (GIF 360x360) a partir de la foto de la máquina
const generatePhotoImage = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseImageService.generateExerciseImage(req.params.exerciseId, req.user!.id, req.file!);
        res.status(200).json({ exercise });
    } catch (error) {
        next(error);
    }
};

export default { listMyExercises, createMyExercise, suggestFromPhoto, generatePhotoImage };
