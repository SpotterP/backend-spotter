import { IExercise, MediaType } from './models/Exercise';
import { IFood } from './models/Food';
import { IUser } from './models/User';
import { IWorkout } from './models/Workout';
import { IWorkoutTemplate } from './models/WorkoutTemplate';

// Datos de ejemplo para llenar la base de datos del gimnasio.
// Los nombres de los ejercicios y de las rutinas son inventados.

// Usuarios para iniciar sesión en la aplicación: uno de cada rol.
// Las contraseñas están sin cifrar y son públicas a propósito (ver el README):
// el hook pre-save del modelo User las cifra al guardarlas.
export const usersSeed: IUser[] = [
    {
        name: 'Admin',
        email: 'admin@example.com',
        password: 'seminari7',
        role: 'ADMIN'
    },
    {
        name: 'Usuario',
        email: 'user@example.com',
        password: 'seminari7',
        role: 'USER'
    }
];

// El campo 'isDeleted' no se indica aquí: el esquema lo pone en false por defecto.
// Los ejercicios del seed no llevan imagen: se pone después desde el backoffice,
// así que los campos de la imagen son opcionales aquí
// Los campos del catalogo importado (nombre en ingles, origen, instrucciones...) tampoco: el esquema les da su valor por defecto
export type ExerciseSeed = Pick<IExercise, 'name' | 'category' | 'met'> & {
    mediaUrl?: string | null;
    mediaType?: MediaType | null;
};

// Ejercicios repartidos entre todas las categorías de EXERCISE_CATEGORIES.
// El catalogo tiene nombre, categoria y el MET (cuanto cuesta el ejercicio, para las calorias).
// Las series y repeticiones las pone cada rutina.
export const exercisesSeed: ExerciseSeed[] = [
    {
        name: 'Press de banca',
        category: 'CHEST',
        met: 5
    },
    {
        name: 'Aperturas con mancuernas',
        category: 'CHEST',
        met: 3.5
    },
    {
        name: 'Dominadas',
        category: 'BACK',
        met: 6
    },
    {
        name: 'Remo con barra',
        category: 'BACK',
        met: 5
    },
    {
        name: 'Sentadilla',
        category: 'LEGS',
        met: 6
    },
    {
        name: 'Prensa de piernas',
        category: 'LEGS',
        met: 5
    },
    {
        name: 'Press militar',
        category: 'SHOULDERS',
        met: 5
    },
    {
        name: 'Elevaciones laterales',
        category: 'SHOULDERS',
        met: 3.5
    },
    {
        name: 'Curl de bíceps',
        category: 'ARMS',
        met: 3.5
    },
    {
        name: 'Fondos en paralelas',
        category: 'ARMS',
        met: 6
    },
    {
        name: 'Plancha abdominal',
        category: 'CORE',
        met: 3.5
    },
    {
        name: 'Cinta a intervalos',
        category: 'CARDIO',
        met: 9
    }
];

// Las rutinas son del usuario 'user@example.com' (el seed pone el dueño al insertarlas).
// Cada ejercicio de la rutina dice su nombre, que el script del seed cambia por el id que MongoDB
// ha dado al ejercicio, y sus propias series y repeticiones. El orden de la lista es el orden de la rutina.
// Los campos 'owner', 'exercises' e 'isDeleted' no se indican aquí: el seed o el esquema los ponen.
export type WorkoutSeed = Omit<IWorkout, 'owner' | 'exercises' | 'isDeleted' | 'deletedAt'> & {
    exerciseItems: { name: string; sets: number; reps: number }[];
};

export const workoutsSeed: WorkoutSeed[] = [
    {
        name: 'Día de pecho',
        description: 'Empuje con barra y mancuernas, y fondos para terminar de cansar el pecho.',
        days: ['MONDAY'],
        exerciseItems: [
            { name: 'Press de banca', sets: 4, reps: 10 },
            { name: 'Aperturas con mancuernas', sets: 3, reps: 12 },
            { name: 'Fondos en paralelas', sets: 3, reps: 10 }
        ]
    },
    {
        name: 'Día de espalda',
        description: 'Tirón vertical y horizontal, con bíceps al final.',
        days: ['TUESDAY'],
        exerciseItems: [
            { name: 'Dominadas', sets: 4, reps: 8 },
            { name: 'Remo con barra', sets: 4, reps: 10 },
            { name: 'Curl de bíceps', sets: 3, reps: 12 }
        ]
    },
    {
        name: 'Pierna',
        description: 'Sentadilla y prensa, con plancha para cerrar el entrenamiento.',
        days: ['MONDAY', 'THURSDAY'],
        exerciseItems: [
            { name: 'Sentadilla', sets: 4, reps: 10 },
            { name: 'Prensa de piernas', sets: 3, reps: 12 },
            { name: 'Plancha abdominal', sets: 3, reps: 1 }
        ]
    },
    {
        name: 'Día de hombro y brazos',
        description: 'Hombro completo y un bloque corto de brazos.',
        days: ['FRIDAY'],
        exerciseItems: [
            { name: 'Press militar', sets: 4, reps: 8 },
            { name: 'Elevaciones laterales', sets: 3, reps: 15 },
            { name: 'Curl de bíceps', sets: 3, reps: 12 },
            { name: 'Fondos en paralelas', sets: 3, reps: 10 }
        ]
    },
    {
        // Sin días: no sale en el calendario hasta que el usuario le ponga alguno
        name: 'Cardio y core',
        description: 'Sesión corta de cardio y abdomen. Los minutos de cardio van en las series.',
        days: [],
        exerciseItems: [
            { name: 'Cinta a intervalos', sets: 20, reps: 1 },
            { name: 'Plancha abdominal', sets: 3, reps: 1 }
        ]
    }
];

// Plantillas de rutina: rutinas ya hechas que un usuario puede copiar a las suyas.
// Igual que las rutinas, cada una trae los nombres de sus ejercicios (que tienen que estar en exercisesSeed)
// y sus propias series y repeticiones. No tienen dueño ni dias.
export type TemplateSeed = Omit<IWorkoutTemplate, 'exercises' | 'isDeleted' | 'deletedAt'> & {
    exerciseItems: { name: string; sets: number; reps: number }[];
};

export const templatesSeed: TemplateSeed[] = [
    {
        name: 'Full body',
        description: 'Todo el cuerpo en una sola sesión: pierna, empuje, tirón y core. Para empezar o para entrenar pocos días.',
        exerciseItems: [
            { name: 'Sentadilla', sets: 3, reps: 10 },
            { name: 'Press de banca', sets: 3, reps: 10 },
            { name: 'Remo con barra', sets: 3, reps: 10 },
            { name: 'Press militar', sets: 3, reps: 10 },
            { name: 'Plancha abdominal', sets: 3, reps: 1 }
        ]
    },
    {
        name: 'Empuje',
        description: 'Pecho, hombro y tríceps: todo lo que se hace empujando.',
        exerciseItems: [
            { name: 'Press de banca', sets: 4, reps: 10 },
            { name: 'Press militar', sets: 3, reps: 10 },
            { name: 'Elevaciones laterales', sets: 3, reps: 15 },
            { name: 'Fondos en paralelas', sets: 3, reps: 10 }
        ]
    },
    {
        name: 'Tirón',
        description: 'Espalda y bíceps: todo lo que se hace tirando.',
        exerciseItems: [
            { name: 'Dominadas', sets: 4, reps: 8 },
            { name: 'Remo con barra', sets: 4, reps: 10 },
            { name: 'Curl de bíceps', sets: 3, reps: 12 }
        ]
    },
    {
        name: 'Pierna',
        description: 'Sentadilla y prensa, con plancha para cerrar.',
        exerciseItems: [
            { name: 'Sentadilla', sets: 4, reps: 10 },
            { name: 'Prensa de piernas', sets: 3, reps: 12 },
            { name: 'Plancha abdominal', sets: 3, reps: 1 }
        ]
    }
];

// Alimentos comunes con sus calorias y sus macros por cada 100 g (valores aproximados,
// para calcular las comidas).
export const foodsSeed: IFood[] = [
    { name: 'Pollo a la plancha', caloriesPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 },
    { name: 'Pechuga de pavo', caloriesPer100g: 135, proteinPer100g: 29, carbsPer100g: 0, fatPer100g: 1.6 },
    { name: 'Ternera magra', caloriesPer100g: 250, proteinPer100g: 26, carbsPer100g: 0, fatPer100g: 15 },
    { name: 'Huevo cocido', caloriesPer100g: 155, proteinPer100g: 13, carbsPer100g: 1.1, fatPer100g: 11 },
    { name: 'Salmón', caloriesPer100g: 208, proteinPer100g: 20, carbsPer100g: 0, fatPer100g: 13 },
    { name: 'Atún al natural', caloriesPer100g: 116, proteinPer100g: 26, carbsPer100g: 0, fatPer100g: 1 },
    { name: 'Merluza', caloriesPer100g: 82, proteinPer100g: 18, carbsPer100g: 0, fatPer100g: 0.9 },
    { name: 'Arroz cocido', caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28.2, fatPer100g: 0.3 },
    { name: 'Pasta cocida', caloriesPer100g: 158, proteinPer100g: 5.8, carbsPer100g: 30.9, fatPer100g: 0.9 },
    { name: 'Pan integral', caloriesPer100g: 247, proteinPer100g: 13, carbsPer100g: 41, fatPer100g: 3.4 },
    { name: 'Patata cocida', caloriesPer100g: 87, proteinPer100g: 1.9, carbsPer100g: 20, fatPer100g: 0.1 },
    { name: 'Avena', caloriesPer100g: 389, proteinPer100g: 17, carbsPer100g: 66, fatPer100g: 6.9 },
    { name: 'Lentejas cocidas', caloriesPer100g: 116, proteinPer100g: 9, carbsPer100g: 20, fatPer100g: 0.4 },
    { name: 'Garbanzos cocidos', caloriesPer100g: 164, proteinPer100g: 8.9, carbsPer100g: 27.4, fatPer100g: 2.6 },
    { name: 'Plátano', caloriesPer100g: 89, proteinPer100g: 1.1, carbsPer100g: 22.8, fatPer100g: 0.3 },
    { name: 'Manzana', caloriesPer100g: 52, proteinPer100g: 0.3, carbsPer100g: 13.8, fatPer100g: 0.2 },
    { name: 'Naranja', caloriesPer100g: 47, proteinPer100g: 0.9, carbsPer100g: 11.8, fatPer100g: 0.1 },
    { name: 'Fresas', caloriesPer100g: 32, proteinPer100g: 0.7, carbsPer100g: 7.7, fatPer100g: 0.3 },
    { name: 'Aguacate', caloriesPer100g: 160, proteinPer100g: 2, carbsPer100g: 8.5, fatPer100g: 14.7 },
    { name: 'Brócoli', caloriesPer100g: 34, proteinPer100g: 2.8, carbsPer100g: 6.6, fatPer100g: 0.4 },
    { name: 'Tomate', caloriesPer100g: 18, proteinPer100g: 0.9, carbsPer100g: 3.9, fatPer100g: 0.2 },
    { name: 'Lechuga', caloriesPer100g: 15, proteinPer100g: 1.4, carbsPer100g: 2.9, fatPer100g: 0.2 },
    { name: 'Zanahoria', caloriesPer100g: 41, proteinPer100g: 0.9, carbsPer100g: 9.6, fatPer100g: 0.2 },
    { name: 'Leche entera', caloriesPer100g: 61, proteinPer100g: 3.2, carbsPer100g: 4.8, fatPer100g: 3.3 },
    { name: 'Yogur natural', caloriesPer100g: 61, proteinPer100g: 3.5, carbsPer100g: 4.7, fatPer100g: 3.3 },
    { name: 'Queso fresco', caloriesPer100g: 98, proteinPer100g: 11, carbsPer100g: 3.4, fatPer100g: 4.3 },
    { name: 'Almendras', caloriesPer100g: 579, proteinPer100g: 21, carbsPer100g: 22, fatPer100g: 50 },
    { name: 'Aceite de oliva', caloriesPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 100 },
    { name: 'Chocolate negro', caloriesPer100g: 546, proteinPer100g: 4.9, carbsPer100g: 61, fatPer100g: 31 },
    { name: 'Pizza margarita', caloriesPer100g: 266, proteinPer100g: 11, carbsPer100g: 33, fatPer100g: 10 }
];
