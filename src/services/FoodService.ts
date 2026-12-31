import type { Collection } from 'mongodb';

import Food, { IFood } from '../models/Food';
import { buildPageInfo, getSkip } from '../utils/pagination';
import { searchRegex } from '../utils/search';

// Devuelve una pagina de alimentos, por orden alfabetico. Si hay texto, solo los que lo llevan en el
// nombre (sin fijarse en mayusculas ni tildes).
export const listFoods = async ({ page, limit, search }: { page: number; limit: number; search?: string }) => {

    const filter = search ? { name: searchRegex(search) } : {};

    const [foods, total] = await Promise.all([
        Food.find(filter).sort({ name: 1 }).skip(getSkip(page, limit)).limit(limit),
        Food.countDocuments(filter)
    ]);

    return { foods, pagination: buildPageInfo(page, limit, total) };

};

// Los tres macros del alimento, en gramos por cada 100 g
export const MACRO_FIELDS = ['proteinPer100g', 'carbsPer100g', 'fatPer100g'] as const;

// Rellena en cada alimento de la lista solo los macros que le faltan (ausentes o null), cambiando cada
// alimento por su nombre exacto. Un 0 es un valor valido y se respeta: no se pisa nada de lo que ya hay,
// no se tocan las calorias, no se crean alimentos y no se tocan las comidas (Meal) ya guardadas.
// Devuelve cuantos alimentos ha actualizado (0 cuando no habia nada que rellenar, asi se puede repetir).
// La coleccion se pasa desde fuera para poder probarla sin la conexion de Mongo del comando.
export const backfillFoodMacros = async (foods: IFood[], foodsCollection: Collection = Food.collection): Promise<number> => {
    let updated = 0;

    for (const food of foods) {
        const existing = await foodsCollection.findOne({ name: food.name }, { projection: { proteinPer100g: 1, carbsPer100g: 1, fatPer100g: 1 } });

        // Un alimento de la lista que no esta en la base no se crea
        if (!existing) {
            continue;
        }

        const missing = MACRO_FIELDS.filter((field) => typeof food[field] === 'number' && (existing[field] === undefined || existing[field] === null));

        if (missing.length === 0) {
            continue;
        }

        const values = Object.fromEntries(missing.map((field) => [field, food[field]]));
        const result = await foodsCollection.updateOne({ _id: existing._id }, { $set: values });

        if (result.modifiedCount > 0) {
            updated += 1;
        }
    }

    return updated;
};

export default { listFoods, backfillFoodMacros };
