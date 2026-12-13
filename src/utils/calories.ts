// Calorias de un entrenamiento. Es una estimacion, no una medida:
// calorias de un ejercicio = MET x peso (kg) x horas que le tocan.
// La duracion del entrenamiento se reparte entre los ejercicios segun sus series:
// el que tiene mas series se lleva mas tiempo y, con el, mas calorias.

// MET que se usa si un ejercicio del catalogo no tiene el suyo (entrenamiento de fuerza moderado)
export const DEFAULT_MET = 5;

// Lo minimo que necesitamos de un entrenamiento ya cargado, con los ejercicios del catalogo
interface SessionForCalories {
    startedAt: Date;
    finishedAt: Date;
    exercises: { exercise: { met?: number | null } | null; sets: unknown[] }[];
}

export interface SessionCalories {
    // Calorias de todo el entrenamiento: la suma de las de sus ejercicios
    total: number | null;
    // Calorias de cada ejercicio, en el mismo orden que session.exercises
    exercises: (number | null)[];
}

// Devuelve las calorias redondeadas. Si no se pueden calcular (el usuario no ha puesto su peso)
// todo es null.
export const sessionCalories = (session: SessionForCalories, weightKg?: number | null): SessionCalories => {
    if (!weightKg) {
        return { total: null, exercises: session.exercises.map(() => null) };
    }

    const hours = (new Date(session.finishedAt).getTime() - new Date(session.startedAt).getTime()) / 3_600_000;
    const totalSets = session.exercises.reduce((sum, item) => sum + item.sets.length, 0);

    // Un entrenamiento sin series no se puede repartir: se calcula entero con el MET medio
    if (totalSets === 0) {
        return { total: Math.round(DEFAULT_MET * weightKg * hours), exercises: session.exercises.map(() => 0) };
    }

    const exercises = session.exercises.map((item) => {
        const exerciseHours = (hours * item.sets.length) / totalSets;

        return Math.round((item.exercise?.met ?? DEFAULT_MET) * weightKg * exerciseHours);
    });

    return { total: exercises.reduce((sum, kcal) => sum + kcal, 0), exercises };
};
