import mongoose from 'mongoose';
import { createHmac, timingSafeEqual } from 'node:crypto';
import Food from '../models/Food';
import Meal, { MealTime } from '../models/Meal';
import { config } from '../config/config';
import { dayMacros, macrosOf } from '../utils/macros';

// Lo que llega en el body para apuntar una comida. La fecha es opcional: si no viene, es hoy.
export type NewMeal = { food: string; grams: number; date?: string; mealTime?: MealTime };
export type NewMeals = { items: Array<{ food?: string; estimateToken?: string; grams: number }>; date?: string; mealTime?: MealTime };

const verifiedEstimate = (token: string) => {
    const [payload, signature] = token.split('.');
    if (!payload || !signature) throw Object.assign(new Error('La estimación ha caducado. Vuelve a calcularla.'), { status: 422 });
    const expected = createHmac('sha256', config.jwt.secret).update(payload).digest();
    let received: Buffer;
    try { received = Buffer.from(signature, 'base64url'); } catch { throw Object.assign(new Error('Estimación no válida'), { status: 422 }); }
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
        throw Object.assign(new Error('Estimación no válida'), { status: 422 });
    }
    let value: { fdcId: number; name: string; dataType: string; caloriesPer100g: number; proteinPer100g?: number; carbsPer100g?: number; fatPer100g?: number; expiresAt: number };
    try { value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { throw Object.assign(new Error('Estimación no válida'), { status: 422 }); }
    if (!Number.isFinite(value.fdcId) || !value.name || !Number.isFinite(value.caloriesPer100g) || value.caloriesPer100g < 0 || value.caloriesPer100g > 1000 || !value.dataType || !Number.isFinite(value.expiresAt) || value.expiresAt < Date.now()) {
        throw Object.assign(new Error('La estimación ha caducado. Vuelve a calcularla.'), { status: 422 });
    }
    // Los macros son opcionales: los tokens de antes no los llevan y USDA no siempre los trae.
    for (const per100g of [value.proteinPer100g, value.carbsPer100g, value.fatPer100g]) {
        if (per100g !== undefined && (!Number.isFinite(per100g) || per100g < 0 || per100g > 100)) {
            throw Object.assign(new Error('Estimación no válida'), { status: 422 });
        }
    }
    return value;
};

// Hoy en formato AAAA-MM-DD (en UTC). La app normalmente manda su fecha local.
const today = () => new Date().toISOString().slice(0, 10);

// Apunta una comida del usuario y calcula sus calorias: kcal por 100 g x gramos / 100.
// Si el alimento no existe, lanza un error 404 y el ErrorHandler lo convierte en la respuesta.
export const createMeal = async (userId: string, data: NewMeal) => {

    const food = await Food.findById(data.food);

    if (!food) {
        throw Object.assign(new Error('El alimento no existe'), { status: 404 });
    }

    const meal = await Meal.create({
        user: new mongoose.Types.ObjectId(userId),
        food: food._id,
        grams: data.grams,
        date: data.date ?? today(),
        mealTime: data.mealTime ?? 'snack',
        calories: Math.round((food.caloriesPer100g * data.grams) / 100),
        // Si el alimento no tiene macros, no se guardan (Mongoose ignora los undefined)
        ...macrosOf(food, data.grams)
    });

    return meal.populate('food');

};

// Guarda en una sola petición los alimentos de una estimación que la persona ya revisó.
export const createMeals = async (userId: string, data: NewMeals) => {
    const catalogItems = data.items.filter((item): item is typeof item & { food: string } => Boolean(item.food));
    const aiItems = data.items.filter((item): item is typeof item & { estimateToken: string } => Boolean(item.estimateToken));
    if (catalogItems.length + aiItems.length !== data.items.length) {
        throw Object.assign(new Error('Cada elemento debe proceder del catálogo o de una estimación válida'), { status: 422 });
    }
    const foodIds = [...new Set(catalogItems.map((item) => item.food))];
    const foods = await Food.find({ _id: { $in: foodIds } });
    const foodById = new Map(foods.map((food) => [String(food._id), food]));

    if (foodById.size !== foodIds.length) {
        throw Object.assign(new Error('Uno de los alimentos ya no existe'), { status: 404 });
    }

    const documents = data.items.map((item) => {
        if (item.estimateToken) {
            const estimate = verifiedEstimate(item.estimateToken);
            return {
                user: new mongoose.Types.ObjectId(userId),
                food: null,
                foodName: estimate.name,
                caloriesPer100g: estimate.caloriesPer100g,
                source: `USDA FoodData Central (${estimate.dataType}; ${estimate.fdcId})`,
                grams: item.grams,
                date: data.date ?? today(),
                mealTime: data.mealTime ?? 'snack',
                calories: Math.round((estimate.caloriesPer100g * item.grams) / 100),
                ...macrosOf(estimate, item.grams)
            };
        }
        const food = foodById.get(item.food!)!;
        return {
            user: new mongoose.Types.ObjectId(userId),
            food: food._id,
            grams: item.grams,
            date: data.date ?? today(),
            mealTime: data.mealTime ?? 'snack',
            calories: Math.round((food.caloriesPer100g * item.grams) / 100),
            ...macrosOf(food, item.grams)
        };
    });

    const meals = await Meal.insertMany(documents);
    const populated = await Meal.populate(meals, 'food');
    return {
        meals: populated,
        totalCalories: populated.reduce((sum, meal) => sum + meal.calories, 0),
        ...dayMacros(populated)
    };
};

// Las comidas de un dia del usuario (por defecto hoy), de la primera a la ultima, con los totales del dia.
// Las comidas antiguas, sin macros, suman 0 en los totales y se devuelven sin esos campos.
export const listMeals = async (userId: string, date?: string) => {

    const day = date ?? today();
    const meals = await Meal.find({ user: userId, date: day }).sort({ createdAt: 1, _id: 1 }).populate('food');

    return {
        date: day,
        meals,
        totalCalories: meals.reduce((sum, meal) => sum + meal.calories, 0),
        ...dayMacros(meals)
    };

};

// Borra una comida, pero solo si es del usuario. Devuelve null si no existe o es de otro (404).
export const deleteMeal = (userId: string, mealId: string) => {

    return Meal.findOneAndDelete({ _id: mealId, user: userId });

};

export default { createMeal, createMeals, listMeals, deleteMeal };
