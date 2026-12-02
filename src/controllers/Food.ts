import { NextFunction, Request, Response } from 'express';
import FoodService from '../services/FoodService';

// Lista los alimentos del catalogo, con busqueda por nombre y paginacion
const listFoods = async (req: Request, res: Response, next: NextFunction) => {
    try {
        // ValidateQuery ya ha comprobado y convertido page, limit y search
        const result = await FoodService.listFoods(res.locals.query);

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

export default { listFoods };
