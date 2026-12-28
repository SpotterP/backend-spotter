import mongoose from 'mongoose';
import BodyWeight from '../models/BodyWeight';
import Meal from '../models/Meal';
import ReadinessSignal from '../models/ReadinessSignal';
import User from '../models/User';
import WorkoutSession, { isWorkingSet } from '../models/WorkoutSession';
import { computeReadiness } from '../utils/readiness';
import { assertUserExists } from '../utils/references';

const DAY = 86400000;

// El dia de hoy en el mismo formato que guarda la API (AAAA-MM-DD)
const today = () => new Date().toISOString().slice(0, 10);

// Suma o resta dias a un dia AAAA-MM-DD
const shiftDay = (day: string, days: number) => new Date(new Date(`${day}T00:00:00.000Z`).getTime() + days * DAY).toISOString().slice(0, 10);

// La readiness de un dia (por defecto hoy) del usuario: junta sus señales, sus ultimas sesiones,
// sus comidas y su peso, y se lo pasa al calculo. Solo mira datos suyos.
export const getReadiness = async (ownerId: string, date?: string) => {

    await assertUserExists(ownerId);

    const day = date ?? today();
    const owner = new mongoose.Types.ObjectId(ownerId);
    const dayStart = new Date(`${day}T00:00:00.000Z`);

    const [todaySignal, previous, sessions, yesterdayMeals, weights, user] = await Promise.all([
        ReadinessSignal.findOne({ owner, date: day }),
        // Su HRV de los 14 dias anteriores
        ReadinessSignal.find({ owner, date: { $gte: shiftDay(day, -14), $lt: day }, hrvMs: { $exists: true } }),
        // Sus sesiones de los ultimos 3 dias (hasta el final de hoy)
        WorkoutSession.find({ user: owner, startedAt: { $gte: new Date(dayStart.getTime() - 3 * DAY), $lt: new Date(dayStart.getTime() + DAY) } }),
        Meal.find({ user: owner, date: shiftDay(day, -1) }),
        BodyWeight.find({ owner, isDeleted: false, date: { $gte: shiftDay(day, -14), $lte: day } }).sort({ date: 1, createdAt: 1 }),
        User.findById(owner).select('calorieGoal')
    ]);

    const recentRpe = sessions.flatMap((session) =>
        session.exercises.flatMap((exercise) => exercise.sets.filter((set) => isWorkingSet(set) && set.rpe !== undefined).map((set) => set.rpe as number))
    );

    const readiness = computeReadiness({
        sleepHours: todaySignal?.sleepHours ?? undefined,
        hrvMs: todaySignal?.hrvMs ?? undefined,
        mood: todaySignal?.mood ?? undefined,
        previousHrv: previous.map((s) => s.hrvMs as number),
        recentRpe,
        recentSessions: sessions.length,
        yesterdayCalories: yesterdayMeals.length > 0 ? yesterdayMeals.reduce((sum, meal) => sum + meal.calories, 0) : undefined,
        calorieGoal: user?.calorieGoal ?? undefined,
        weights: weights.map((w) => w.weightKg)
    });

    return { date: day, ...readiness };

};

export default { getReadiness };
