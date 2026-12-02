// Calorias de un entrenamiento. Es una estimacion, no una medida:
// calorias = MET x peso (kg) x horas, con el MET medio de los ejercicios segun sus series.

// MET que se usa si un ejercicio del catalogo no tiene el suyo (entrenamiento de fuerza moderado)
export const DEFAULT_MET = 5;

// Lo minimo que necesitamos de un entrenamiento ya cargado, con los ejercicios del catalogo
interface SessionForCalories {
    startedAt: Date;
    finishedAt: Date;
    exercises: { exercise: { met?: number | null } | null; sets: unknown[] }[];
}

// Devuelve las calorias redondeadas, o null si no se puede calcular (el usuario no ha puesto su peso)
export const caloriesBurned = (session: SessionForCalories, weightKg?: number | null): number | null => {
    if (!weightKg) {
        return null;
    }

    const hours = (new Date(session.finishedAt).getTime() - new Date(session.startedAt).getTime()) / 3_600_000;

    // MET medio: cada ejercicio pesa segun cuantas series ha hecho
    let weightedMet = 0;
    let totalSets = 0;

    for (const item of session.exercises) {
        weightedMet += (item.exercise?.met ?? DEFAULT_MET) * item.sets.length;
        totalSets += item.sets.length;
    }

    const met = totalSets > 0 ? weightedMet / totalSets : DEFAULT_MET;

    return Math.round(met * weightKg * hours);
};
