import mongoose from 'mongoose';
import Food from '../models/Food';
import Meal, { MealTime } from '../models/Meal';

// Lo que llega en el body para apuntar una comida. La fecha es opcional: si no viene, es hoy.
export type NewMeal = { food: string; grams: number; date?: string; mealTime?: MealTime };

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
        calories: Math.round((food.caloriesPer100g * data.grams) / 100)
    });

    return meal.populate('food');

};

// Las comidas de un dia del usuario (por defecto hoy), de la primera a la ultima, con el total de calorias
export const listMeals = async (userId: string, date?: string) => {

    const day = date ?? today();
    const meals = await Meal.find({ user: userId, date: day }).sort({ createdAt: 1, _id: 1 }).populate('food');

    return { date: day, meals, totalCalories: meals.reduce((sum, meal) => sum + meal.calories, 0) };

};

// Borra una comida, pero solo si es del usuario. Devuelve null si no existe o es de otro (404).
export const deleteMeal = (userId: string, mealId: string) => {

    return Meal.findOneAndDelete({ _id: mealId, user: userId });

};

export default { createMeal, listMeals, deleteMeal };
