import mongoose from 'mongoose';
import { config } from './config/config';
import Logging from './library/Logging';
import Exercise from './models/Exercise';
import Food from './models/Food';
import User from './models/User';
import Workout from './models/Workout';
import WorkoutTemplate from './models/WorkoutTemplate';
import { exercisesSeed, foodsSeed, templatesSeed, usersSeed, workoutsSeed } from './seed-data';

// Llena la base de datos con los datos de ejemplo de seed-data.ts.
//
//   npm run seed             inserta los datos solo si la base de datos está vacía
//   npm run seed -- --reset  borra los usuarios, los ejercicios, las rutinas y las plantillas y vuelve a insertarlos
//
// Los alimentos tambien se añaden aparte, igual que las plantillas.
// Las plantillas de rutina se añaden aparte: si no hay ninguna, se crean con los ejercicios que ya haya en la base,
// aunque la base ya tenga datos (asi una base antigua las recibe sin tener que borrarla).
//
// Siempre trabaja sobre la base de datos del .env (MONGO_URL).

const reset = process.argv.includes('--reset');

const seed = async () => {
    await mongoose.connect(config.mongo.url);
    Logging.info(`Conectado a ${config.mongo.url}`);

    if (reset) {
        // Ojo: deleteMany({}) es un borrado fisico real y a proposito.
        // El reset del seed es el unico punto que hace borrado duro: asi tambien
        // se limpian los documentos que se habian borrado logicamente (soft delete).
        const users = await User.deleteMany({});
        const exercises = await Exercise.deleteMany({});
        const workouts = await Workout.deleteMany({});
        const templates = await WorkoutTemplate.deleteMany({});
        await Food.deleteMany({});
        Logging.warning(`Borrados ${users.deletedCount} usuarios, ${exercises.deletedCount} ejercicios, ${workouts.deletedCount} rutinas y ${templates.deletedCount} plantillas`);
    }

    const usersInDb = await User.countDocuments();
    const exercisesInDb = await Exercise.countDocuments();
    const workoutsInDb = await Workout.countDocuments();

    if (usersInDb > 0 || exercisesInDb > 0 || workoutsInDb > 0) {
        Logging.warning('La base de datos ya tiene datos. Para rehacerla: npm run seed -- --reset');
        await seedTemplates();
        await seedFoods();
        return;
    }

    // create() dispara los hooks del modelo: la contrasena del usuario se guarda cifrada
    const createdUsers = await User.create(usersSeed);
    Logging.info(`Usuarios creados: ${createdUsers.length}`);

    // Primero los ejercicios, porque las rutinas los referencian por su id
    const createdExercises = await Exercise.create(exercisesSeed);
    Logging.info(`Ejercicios creados: ${createdExercises.length}`);

    // Las rutinas del seed son del usuario normal (el USER del seed)
    const owner = createdUsers.find((user) => user.role === 'USER');

    if (!owner) {
        throw new Error('En seed-data.ts tiene que haber un usuario con rol USER para ser el dueño de las rutinas');
    }

    // Cada rutina trae los nombres de sus ejercicios; aquí se cambian por los ids que les ha dado MongoDB
    const workoutsWithExercises = workoutsSeed.map(({ exerciseItems, ...workout }) => {
        const exercises = exerciseItems.map(({ name, sets, reps }) => {
            const exercise = createdExercises.find((created) => created.name === name);

            if (!exercise) {
                throw new Error(`En seed-data.ts hay una rutina con un ejercicio que no existe: ${name}`);
            }

            return { exercise: exercise._id, sets, reps };
        });

        return { ...workout, owner: owner._id, exercises };
    });

    const createdWorkouts = await Workout.insertMany(workoutsWithExercises);
    Logging.info(`Rutinas creadas: ${createdWorkouts.length}`);

    await seedTemplates();
    await seedFoods();
};

// Crea las plantillas de rutina si no hay ninguna. Usa los ejercicios que haya en la base de datos, por su nombre:
// una plantilla con algun ejercicio que no esta no se crea (se avisa), para no dejar una plantilla a medias
const seedTemplates = async () => {
    if ((await WorkoutTemplate.countDocuments()) > 0) {
        Logging.info('Ya hay plantillas de rutina: no se crean otras');
        return;
    }

    // Solo los del catalogo: un ejercicio propio puede llamarse igual
    const exercises = await Exercise.find({ owner: null, isDeleted: false });

    const templates = templatesSeed.flatMap(({ exerciseItems, ...template }) => {
        const items = exerciseItems.map(({ name, sets, reps }) => ({ exercise: exercises.find((exercise) => exercise.name === name)?._id, sets, reps }));

        if (items.some((item) => !item.exercise)) {
            Logging.warning(`La plantilla ${template.name} no se crea: le falta algún ejercicio en la base de datos`);
            return [];
        }

        return [{ ...template, exercises: items }];
    });

    const created = await WorkoutTemplate.insertMany(templates);
    Logging.info(`Plantillas de rutina creadas: ${created.length}`);
};

// Crea los alimentos si no hay ninguno, aunque la base ya tenga otros datos (asi una base antigua los recibe)
const seedFoods = async () => {
    if ((await Food.countDocuments()) > 0) {
        Logging.info('Ya hay alimentos: no se crean otros');
        return;
    }

    const created = await Food.create(foodsSeed);
    Logging.info(`Alimentos creados: ${created.length}`);
};

seed()
    .catch((error) => {
        Logging.error(error);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
