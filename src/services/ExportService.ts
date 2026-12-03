import mongoose from 'mongoose';
import BodyWeight from '../models/BodyWeight';
import User from '../models/User';
import Workout from '../models/Workout';
import WorkoutSession from '../models/WorkoutSession';

// Junta todo lo que la app sabe del usuario para que se lo pueda llevar en un archivo.
// Solo lo suyo: el dueño sale del token. Nunca la contraseña ni los tokens.
export const exportMyData = async (userId: string) => {

    const owner = new mongoose.Types.ObjectId(userId);

    const [profile, routines, sessions, bodyWeights] = await Promise.all([
        // El perfil, sin los campos que no son suyos: contraseña, versión de los tokens
        // y el hash de recuperación quedan fuera del archivo
        User.findById(owner).select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpires'),

        // Sus rutinas activas
        Workout.find({ owner, isDeleted: false }).sort({ name: 1 }),

        // Sus entrenamientos, con el nombre de cada ejercicio para que el archivo se entienda solo
        WorkoutSession.find({ user: owner }).sort({ startedAt: -1 }).populate('exercises.exercise', 'name'),

        // Sus pesos, del mas reciente al mas viejo
        BodyWeight.find({ owner, isDeleted: false }).sort({ date: -1 })
    ]);

    return { profile, routines, sessions, bodyWeights };

};

export default { exportMyData };
