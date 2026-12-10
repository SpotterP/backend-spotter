import { NextFunction, Request, Response } from 'express';
import MealService from '../services/MealService';
import MealAiService from '../services/MealAiService';

// Controladores de las comidas del propio usuario (/users/me/meals).
// El usuario siempre es el del token (req.user.id).

// Apunta una comida
const createMeal = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const meal = await MealService.createMeal(req.user!.id, req.body);

        // 201: se ha creado un recurso nuevo. Si el alimento no existe, el ErrorHandler responde 404
        res.status(201).json({ meal });
    } catch (error) {
        next(error);
    }
};

// Calcula una propuesta con IA, pero no la guarda: Marta la revisa y la confirma aparte.
const estimateMeal = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const estimate = await MealAiService.estimateMeal(req.body.description);
        res.status(200).json(estimate);
    } catch (error) {
        next(error);
    }
};

// Calcula una propuesta a partir de un audio (un dia entero), pero tampoco la guarda.
const estimateMealAudio = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const estimate = await MealAiService.estimateMealFromAudio(req.file!);
        res.status(200).json(estimate);
    } catch (error) {
        next(error);
    }
};

// Calcula una propuesta a partir de una foto, sin guardarla en ningun sitio.
const estimateMealPhoto = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const estimate = await MealAiService.estimateMealFromPhoto(req.file!);
        res.status(200).json(estimate);
    } catch (error) {
        next(error);
    }
};

// Guarda juntos los alimentos confirmados; las referencias de IA se validan con el token firmado.
const createMeals = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await MealService.createMeals(req.user!.id, req.body);
        res.status(201).json(result);
    } catch (error) {
        next(error);
    }
};

// Devuelve las comidas de un dia con el total de calorias
const listMeals = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await MealService.listMeals(req.user!.id, res.locals.query.date);

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

// Borra una comida. Si es de otro usuario o no existe, 404
const deleteMeal = async (req: Request<{ mealId: string }>, res: Response, next: NextFunction) => {
    try {
        const meal = await MealService.deleteMeal(req.user!.id, req.params.mealId);

        if (meal) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { createMeal, estimateMeal, estimateMealAudio, estimateMealPhoto, createMeals, listMeals, deleteMeal };
