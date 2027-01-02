import path from 'node:path';
import swaggerJsdoc from 'swagger-jsdoc';
import j2s from 'joi-to-swagger';
import { MUSCLE_SUBPART_IDS } from '../data/muscles';
import { Schemas } from '../middleware/Joi';
import { EXERCISE_CATEGORIES } from '../models/Exercise';
import { config } from './config';

// La documentación de cada endpoint está escrita en un comentario /** @openapi */
// encima de su ruta, en src/routes/. Aquí solo se montan las piezas comunes.

// Los esquemas del body salen de los mismos esquemas de Joi que validan las
// peticiones, así que no se pueden quedar desfasados.
const { swagger: registerInput } = j2s(Schemas.auth.register);
const { swagger: loginInput } = j2s(Schemas.auth.login);
const { swagger: keycloakLoginInput } = j2s(Schemas.auth.keycloak);
const { swagger: refreshInput } = j2s(Schemas.auth.refresh);
const { swagger: forgotPasswordInput } = j2s(Schemas.auth.forgotPassword);
const { swagger: resetPasswordInput } = j2s(Schemas.auth.resetPassword);
const { swagger: userInput } = j2s(Schemas.user.create);
const { swagger: updateMeInput } = j2s(Schemas.user.updateMe);
const { swagger: changePasswordInput } = j2s(Schemas.user.changePassword);
const { swagger: deleteMeInput } = j2s(Schemas.user.deleteMe);
const { swagger: exerciseInput } = j2s(Schemas.exercise.create);
const { swagger: workoutInput } = j2s(Schemas.workout.create);
const { swagger: workoutAdminInput } = j2s(Schemas.workout.adminCreate);
const { swagger: sessionInput } = j2s(Schemas.session.create);
const { swagger: mealInput } = j2s(Schemas.meal.create);
const { swagger: bodyWeightInput } = j2s(Schemas.bodyWeight.create);
const { swagger: heartRateInput } = j2s(Schemas.heartRate.create);
const { swagger: readinessSignalInput } = j2s(Schemas.readinessSignal.save);
const { swagger: bodyMeasurementInput } = j2s(Schemas.bodyMeasurement.create);
const { swagger: sessionPhotoUpdate } = j2s(Schemas.sessionPhoto.update);
const { swagger: friendInput } = j2s(Schemas.friend.create);
const { swagger: supplementInput } = j2s(Schemas.supplement.create);
const { swagger: petChooseInput } = j2s(Schemas.pet.choose);
const { swagger: musicConnectInput } = j2s(Schemas.music.connect);
const { swagger: musicPlaylistInput } = j2s(Schemas.music.playlist);

// Lo que devuelve la API no es igual a lo que se envía: lleva el _id, las fechas que
// pone MongoDB y las marcas del borrado lógico, que no se envían nunca en el body.
const storedFields = {
    _id: { type: 'string', example: '6ab3f2fe9c500204a7d5f80b' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    isDeleted: { type: 'boolean', example: false },
    deletedAt: { type: 'string', format: 'date-time', nullable: true, example: null }
};

// El usuario se devuelve sin la contraseña. El rol sale del esquema de Joi, que a su vez
// sale del modelo, así que se documenta con los mismos valores: ADMIN y USER.
const { password: _password, ...userFields } = userInput.properties;

// required: los campos que la API devuelve siempre. Los tests de contrato fallan si falta alguno
const userSchema = {
    type: 'object',
    required: ['_id', 'name', 'email', 'role'],
    properties: {
        ...storedFields,
        ...userFields,
        // El sexo solo se declara al registrarse (ver RegisterInput): si no se envio, la cuenta
        // se crea sin ese dato y el campo no aparece en el usuario devuelto
        sex: { type: 'string', enum: ['hombre', 'mujer'], example: 'mujer', description: 'Opcional: solo sale si se declaro al registrarse' }
    }
};

const exerciseSchema = {
    type: 'object',
    required: ['_id', 'name', 'category'],
    properties: {
        ...storedFields,
        ...exerciseInput.properties,
        // Sin traducción, el nombre en ese idioma es null
        nameEn: { type: 'string', nullable: true, example: 'Bench press' },
        nameCa: { type: 'string', nullable: true, example: 'Press de banca' },
        // La imagen es opcional: un ejercicio sin ella lleva los dos campos en null
        mediaUrl: { type: 'string', nullable: true, example: 'http://localhost:9000/exercise-media/sentadilla-bulgara.gif' },
        mediaType: { type: 'string', enum: ['IMAGE', 'GIF', null], nullable: true, example: 'GIF' },
        // Datos del catálogo importado: los escribe el importador, la API no los acepta
        source: { type: 'string', enum: ['manual', 'gymgifsdb'], example: 'gymgifsdb' },
        externalId: { type: 'string', nullable: true, example: 'biceps/barbell-curl' },
        muscle: { type: 'string', nullable: true, example: 'biceps' },
        equipment: { type: 'string', nullable: true, example: 'barbell' },
        instructions: { type: 'array', items: { type: 'string' }, description: 'Pasos del ejercicio en español' },
        instructionsEn: { type: 'array', items: { type: 'string' }, description: 'Pasos del ejercicio en inglés' },
        instructionsCa: { type: 'array', items: { type: 'string' }, description: 'Pasos del ejercicio en catalán (los traduce el importador; la API no los acepta). Vacío si no se han traducido' },
        mediaCustom: { type: 'boolean', description: 'true si un ADMIN puso, cambió o quitó la imagen a mano: el importador no la toca', example: false }
    }
};

// Una rutina guardada lleva el dueño (owner) y cada ejercicio como { exercise: id, sets, reps }.
const workoutSchema = {
    type: 'object',
    properties: { ...storedFields, owner: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' }, ...workoutInput.properties }
};

// Al leer una rutina el servicio hace populate y devuelve cada ejercicio del catálogo entero,
// junto con las series y repeticiones de esa rutina.
const populatedWorkoutSchema = {
    type: 'object',
    required: ['_id', 'name', 'owner', 'days', 'exercises'],
    properties: {
        ...workoutSchema.properties,
        exercises: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    exercise: exerciseSchema,
                    sets: { type: 'integer', example: 4 },
                    reps: { type: 'integer', example: 10 },
                    supersetGroup: { type: 'integer', description: 'Opcional. Los ejercicios con el mismo numero forman una superserie (de 2 a 4)', example: 1 }
                }
            }
        }
    }
};

// Un entrenamiento guardado lleva el usuario, la rutina (si la hay) y las fechas. Al leerlo,
// cada ejercicio sale entero (populate) con sus series.
const sessionPhotoSchema = {
    type: 'object',
    properties: {
        _id: { type: 'string', example: '6ab3f2fe9c500204a7d5f8d1' },
        contentType: { type: 'string', example: 'image/jpeg' },
        visibility: { type: 'string', enum: ['ONLY_ME', 'FRIENDS'], example: 'ONLY_ME' },
        createdAt: { type: 'string', example: '2026-12-02T19:10:00.000Z' }
    }
};

// Una foto de progreso: sin direccion publica ni clave del archivo, la imagen se pide aparte con la sesion
const progressPhotoSchema = {
    type: 'object',
    properties: {
        _id: { type: 'string', example: '6ab3f2fe9c500204a7d5f8e1' },
        contentType: { type: 'string', enum: ['image/jpeg', 'image/png'], example: 'image/jpeg' },
        date: { type: 'string', description: 'Día en que se subió (AAAA-MM-DD, UTC)', example: '2026-12-02' },
        createdAt: { type: 'string', format: 'date-time', example: '2026-12-02T19:10:00.000Z' }
    }
};

const sessionSchema = {
    type: 'object',
    required: ['_id', 'user', 'startedAt', 'finishedAt', 'exercises'],
    properties: {
        _id: storedFields._id,
        createdAt: storedFields.createdAt,
        updatedAt: storedFields.updatedAt,
        user: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' },
        ...sessionInput.properties,
        // Calorias estimadas (MET x peso x horas). Es null si el usuario no ha puesto su peso
        caloriesBurned: { type: 'integer', nullable: true, example: 310 },
        photos: { type: 'array', items: sessionPhotoSchema },
        // Canciones que sonaron durante el entrenamiento. Vacia si no tiene o es un entrenamiento antiguo
        tracks: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    title: { type: 'string', example: 'La canción del entreno' },
                    artist: { type: 'string', example: 'Marta y los suyos' },
                    playedAt: { type: 'string', format: 'date-time', example: '2026-12-30T18:10:00.000Z' }
                }
            }
        },
        exercises: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    // La exportación de datos solo trae el id y el nombre del ejercicio
                    exercise: { ...exerciseSchema, required: ['_id', 'name'] },
                    sets: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: {
                                reps: { type: 'integer', example: 10 },
                                weight: { type: 'number', example: 60 },
                                rpe: { type: 'integer', minimum: 1, maximum: 10, description: 'Opcional: esfuerzo percibido de esta serie', example: 8 },
                                note: { type: 'string', maxLength: 200, description: 'Nota de texto opcional de esta serie', example: 'Me costó estabilizarme' },
                                type: { type: 'string', enum: ['NORMAL', 'WARMUP', 'FAILURE', 'DROPSET'], description: 'Tipo de serie. El calentamiento no cuenta para records, logros ni volumen', example: 'NORMAL' },
                                muscleSubpart: {
                                    type: 'string',
                                    enum: MUSCLE_SUBPART_IDS,
                                    description: 'Opcional: id de la subparte muscular del catálogo sobre la que se anotó la serie',
                                    example: 'braquial-cabeza-larga'
                                },
                                isRecord: { type: 'boolean', description: 'true si es un record personal: ninguna serie anterior de ese ejercicio tiene a la vez igual o mas peso e iguales o mas repeticiones', example: false }
                            }
                        }
                    },
                    supersetGroup: { type: 'integer', description: 'Opcional. Los ejercicios con el mismo numero se hicieron en superserie', example: 1 },
                    // Altura a la que se dejo la maquina en ese ejercicio. Opcional: los entrenamientos antiguos no la tienen
                    height: { type: 'number', minimum: 0, maximum: 500, description: 'Opcional. Altura a la que se dejo la maquina en este ejercicio (el numero que marca la maquina)', example: 7 },
                    // Calorias estimadas de este ejercicio. La suma de todos es el caloriesBurned del entrenamiento
                    caloriesBurned: { type: 'integer', nullable: true, example: 186 }
                }
            }
        }
    }
};

// Al guardar un entrenamiento, cada ejercicio vuelve solo con su id. Entero sale al leerlo
const createdSessionSchema = {
    ...sessionSchema,
    properties: {
        ...sessionSchema.properties,
        exercises: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    ...sessionSchema.properties.exercises.items.properties,
                    exercise: { type: 'string', example: '6ab3f2fe9c500204a7d5f8b1' }
                }
            }
        }
    }
};

const foodSchema = {
    type: 'object',
    properties: {
        _id: storedFields._id,
        createdAt: storedFields.createdAt,
        updatedAt: storedFields.updatedAt,
        name: { type: 'string', example: 'Pollo a la plancha' },
        caloriesPer100g: { type: 'number', example: 165 },
        // Faltan en los alimentos del catalogo antiguo
        proteinPer100g: { type: 'number', nullable: true, example: 31 },
        carbsPer100g: { type: 'number', nullable: true, example: 0 },
        fatPer100g: { type: 'number', nullable: true, example: 3.6 }
    }
};

// Una comida apuntada lleva el alimento completo y las calorias ya calculadas
const mealSchema = {
    type: 'object',
    properties: {
        _id: storedFields._id,
        createdAt: storedFields.createdAt,
        updatedAt: storedFields.updatedAt,
        user: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' },
        food: { ...foodSchema, nullable: true },
        foodName: { type: 'string', example: 'Pasta boloñesa' },
        caloriesPer100g: { type: 'number', example: 165 },
        source: { type: 'string', example: 'USDA FoodData Central (Foundation; 123456)' },
        grams: { type: 'number', example: 150 },
        date: { type: 'string', example: '2026-12-02' },
        mealTime: { type: 'string', enum: ['desayuno', 'comida', 'cena', 'snack'], example: 'comida' },
        calories: { type: 'integer', example: 248 },
        // Gramos de proteina, hidratos y grasa de la comida. Faltan en las comidas de antes y en
        // los alimentos sin macros: no se les inventa un 0.
        protein: { type: 'number', nullable: true, example: 46.5 },
        carbs: { type: 'number', nullable: true, example: 0 },
        fat: { type: 'number', nullable: true, example: 5.4 }
    }
};

// Un peso apuntado lleva el dueño y el dia del pesaje
const bodyWeightSchema = {
    type: 'object',
    properties: {
        _id: storedFields._id,
        createdAt: storedFields.createdAt,
        updatedAt: storedFields.updatedAt,
        owner: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' },
        weightKg: { type: 'number', example: 78.5 },
        date: { type: 'string', example: '2026-12-02' },
        isDeleted: storedFields.isDeleted,
        deletedAt: storedFields.deletedAt
    }
};

// Una especie del catalogo de mascotas: id estable, nombre en español y estilo
const petSpeciesSchema = {
    type: 'object',
    properties: {
        id: { type: 'string', example: 'dragon', description: 'Id estable de la especie: lo que se guarda al elegirla' },
        name: { type: 'string', example: 'Dragón' },
        style: { type: 'string', enum: ['masculino', 'mono'], example: 'masculino' }
    }
};

// Una subparte (componente) del catálogo de músculos
const muscleSubpartSchema = {
    type: 'object',
    required: ['id', 'name', 'part', 'group'],
    properties: {
        id: { type: 'string', enum: MUSCLE_SUBPART_IDS, example: 'braquial-cabeza-larga', description: 'Id estable de la subparte: lo que se guarda en la serie' },
        name: { type: 'string', example: 'Braquial cabeza larga' },
        part: { type: 'string', example: 'biceps', description: 'Id de la parte muscular a la que pertenece' },
        group: { type: 'string', enum: [...EXERCISE_CATEGORIES], example: 'ARMS', description: 'Grupo muscular al que pertenece' }
    }
};

// Una parte muscular dentro de un grupo, con sus componentes
const musclePartSchema = {
    type: 'object',
    required: ['id', 'name', 'group', 'subparts'],
    properties: {
        id: { type: 'string', example: 'biceps', description: 'Id estable de la parte muscular' },
        name: { type: 'string', example: 'Bíceps' },
        group: { type: 'string', enum: [...EXERCISE_CATEGORIES], example: 'ARMS' },
        subparts: {
            type: 'array',
            items: { $ref: '#/components/schemas/MuscleSubpart' }
        }
    }
};

// Un grupo muscular del catálogo, con sus partes y subpartes
const muscleGroupSchema = {
    type: 'object',
    required: ['id', 'name', 'parts'],
    properties: {
        id: { type: 'string', enum: [...EXERCISE_CATEGORIES], example: 'ARMS' },
        name: { type: 'string', example: 'Brazos' },
        parts: {
            type: 'array',
            items: { $ref: '#/components/schemas/MusclePart' }
        }
    }
};

// Las señales de un dia para la readiness: solo salen los datos que la persona compartio
const readinessSignalSchema = {
    type: 'object',
    properties: {
        _id: storedFields._id,
        createdAt: storedFields.createdAt,
        updatedAt: storedFields.updatedAt,
        owner: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' },
        date: { type: 'string', example: '2026-12-28' },
        sleepHours: { type: 'number', example: 7 },
        hrvMs: { type: 'number', example: 62 },
        mood: { type: 'integer', example: 4 },
        source: { type: 'string', enum: ['HEALTH_CONNECT', 'APPLE_HEALTH', 'MANUAL'], example: 'MANUAL' }
    }
};

// La readiness del dia: nivel, recomendacion, señales usadas con su motivo y lo que falta
const readinessSchema = {
    type: 'object',
    properties: {
        date: { type: 'string', example: '2026-12-28' },
        level: { type: 'string', nullable: true, enum: ['GREEN', 'YELLOW', 'RED'], example: 'GREEN' },
        enoughData: { type: 'boolean', example: true },
        recommendation: { type: 'string', nullable: true, enum: ['INCREASE_MODERATE', 'MAINTAIN', 'REDUCE'], example: 'MAINTAIN' },
        summary: { type: 'string', example: 'Tus señales son normales: mantén tu plan.' },
        signals: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    key: { type: 'string', enum: ['sleep', 'hrv', 'mood', 'load', 'meals', 'weight'], example: 'sleep' },
                    value: { type: 'number', example: 7 },
                    unit: { type: 'string', example: 'h' },
                    effect: { type: 'string', enum: ['FAVOR', 'CONTRA', 'NEUTRAL'], example: 'FAVOR' },
                    reason: { type: 'string', example: 'Has dormido 7 h, suficiente para recuperarte' }
                }
            }
        },
        missing: { type: 'array', items: { type: 'string' }, example: [] },
        note: { type: 'string', example: 'Es una orientación a partir de tus datos: no diagnostica lesiones ni cambia tu plan por sí sola.' }
    }
};

const readinessExample = {
    date: '2026-12-28',
    level: 'GREEN',
    enoughData: true,
    recommendation: 'INCREASE_MODERATE',
    summary: 'Llegas descansado: puedes mantener tu plan y, si te encuentras bien, subir un poco la intensidad.',
    signals: [
        { key: 'sleep', value: 7.5, unit: 'h', effect: 'FAVOR', reason: 'Has dormido 7.5 h, suficiente para recuperarte' },
        { key: 'mood', value: 4, unit: '/5', effect: 'FAVOR', reason: 'Te sientes bien (ánimo 4 de 5)' }
    ],
    missing: ['hrv'],
    note: 'Es una orientación a partir de tus datos: no diagnostica lesiones ni cambia tu plan por sí sola.'
};

// Unas medidas apuntadas: solo salen las que se rellenaron
const bodyMeasurementSchema = {
    type: 'object',
    properties: {
        _id: storedFields._id,
        createdAt: storedFields.createdAt,
        updatedAt: storedFields.updatedAt,
        owner: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' },
        chestCm: { type: 'number', example: 98 },
        waistCm: { type: 'number', example: 74.5 },
        hipsCm: { type: 'number', example: 96 },
        armCm: { type: 'number', example: 31 },
        thighCm: { type: 'number', example: 55 },
        date: { type: 'string', example: '2026-12-02' },
        isDeleted: storedFields.isDeleted,
        deletedAt: storedFields.deletedAt
    }
};

// Ejemplos que se ven en la página de Swagger, con datos del dominio del gimnasio
const exerciseExample = {
    _id: '6ab3f2fe9c500204a7d5f8b1',
    name: 'Press de banca',
    category: 'CHEST',
    createdAt: '2026-09-23T10:00:00.000Z',
    updatedAt: '2026-09-23T10:00:00.000Z',
    isDeleted: false,
    deletedAt: null
};

const workoutExample = {
    _id: '6ab3f2fe9c500204a7d5f8c1',
    name: 'Día de pecho',
    description: 'Press de banca y aperturas para terminar.',
    owner: '6ab3f2fe9c500204a7d5f8a2',
    days: ['MONDAY', 'THURSDAY'],
    exercises: [{ exercise: exerciseExample._id, sets: 4, reps: 10 }],
    createdAt: '2026-09-23T10:00:00.000Z',
    updatedAt: '2026-09-23T10:00:00.000Z',
    isDeleted: false,
    deletedAt: null
};

const populatedWorkoutExample = { ...workoutExample, exercises: [{ exercise: exerciseExample, sets: 4, reps: 10 }] };

// Una respuesta correcta: el esquema de lo que se devuelve y un ejemplo con datos de verdad
const okResponse = (description: string, schema: object, example: object) => ({
    description,
    content: { 'application/json': { schema, example } }
});

// Una respuesta de error: siempre un message, con un ejemplo del mensaje real
const errorResponse = (description: string, message: string) => ({
    description,
    content: {
        'application/json': {
            schema: {
                type: 'object',
                required: ['message'],
                properties: { message: { type: 'string' } }
            },
            example: { message }
        }
    }
});

// Los cuatro codigos estables de los 401 del flujo de token. El cliente decide con ellos si
// renueva la sesion, sin comparar el texto del mensaje, que se mantiene igual por los clientes
// ya desplegados.
const unauthorizedCodes = ['TOKEN_MISSING', 'TOKEN_INVALID', 'TOKEN_EXPIRED', 'SESSION_REVOKED'];

// El 401 del flujo de token lleva message y code: es el unico error con esa forma
const unauthorizedResponse = (description: string, message: string, code: string) => ({
    description,
    content: {
        'application/json': {
            schema: {
                type: 'object',
                required: ['message', 'code'],
                properties: {
                    message: { type: 'string' },
                    code: { type: 'string', enum: unauthorizedCodes }
                }
            },
            example: { message, code }
        }
    }
});

const userExample = {
    _id: '6ab3f2fe9c500204a7d5f8a1',
    name: 'Admin',
    email: 'admin@example.com',
    role: 'ADMIN',
    createdAt: '2026-10-05T10:00:00.000Z',
    updatedAt: '2026-10-05T10:00:00.000Z',
    isDeleted: false,
    deletedAt: null
};

const readinessSignalExample = {
    _id: '6ab3f2fe9c500204a7d5f8c9',
    owner: '6ab3f2fe9c500204a7d5f8a2',
    date: '2026-12-28',
    sleepHours: 7,
    hrvMs: 62,
    mood: 4,
    source: 'MANUAL',
    createdAt: '2026-12-28T07:30:00.000Z',
    updatedAt: '2026-12-28T07:30:00.000Z'
};

const bodyWeightExample = {
    _id: '6ab3f2fe9c500204a7d5f8c4',
    owner: '6ab3f2fe9c500204a7d5f8a2',
    weightKg: 78.5,
    date: '2026-12-02',
    createdAt: '2026-12-02T07:30:00.000Z',
    updatedAt: '2026-12-02T07:30:00.000Z',
    isDeleted: false,
    deletedAt: null
};

// Un suplemento guardado lleva el dueño, el nombre y, si los hay, la dosis, la hora y la nota
const supplementSchema = {
    type: 'object',
    properties: {
        _id: storedFields._id,
        createdAt: storedFields.createdAt,
        updatedAt: storedFields.updatedAt,
        owner: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' },
        ...supplementInput.properties,
        isDeleted: storedFields.isDeleted,
        deletedAt: storedFields.deletedAt
    }
};

const supplementExample = {
    _id: '6ab3f2fe9c500204a7d5f8c9',
    owner: '6ab3f2fe9c500204a7d5f8a2',
    name: 'Creatina',
    dose: '5 g',
    reminderTime: '08:30',
    notes: 'En ayunas',
    createdAt: '2026-12-02T07:30:00.000Z',
    updatedAt: '2026-12-02T07:30:00.000Z',
    isDeleted: false,
    deletedAt: null
};

const swaggerPath = (filePath: string) => filePath.replace(/\\/g, '/');

const swaggerDocument = swaggerJsdoc({
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'Gym API',
            version: '1.0.0',
            description: 'API de ejercicios, rutinas y usuarios del Seminari 7 (Node.js, Express, TypeScript y MongoDB).'
        },
        servers: [{ url: `http://localhost:${config.server.port}` }],
        tags: [
            { name: 'Health', description: 'Comprobar que la API responde' },
            { name: 'Auth', description: 'Registro, login y renovación del token' },
            { name: 'Exercises', description: 'Ejercicios del gimnasio' },
            { name: 'Workouts', description: 'Rutinas, con los ejercicios que las forman' },
            { name: 'Users', description: 'Usuarios del backoffice' },
            { name: 'My progress', description: 'Progreso del propio usuario: entrenamientos, días y ejercicios' },
            { name: 'My achievements', description: 'Logros del propio usuario por pesos clave en cada ejercicio' },
            { name: 'My sessions', description: 'Entrenamientos realizados por el propio usuario' },
            { name: 'Foods', description: 'Catálogo de alimentos con sus calorías por 100 g' },
            { name: 'My meals', description: 'Comidas que apunta el propio usuario, con sus calorías' },
            { name: 'My body weight', description: 'Peso corporal que apunta el propio usuario' },
            { name: 'My readiness', description: 'Señales diarias de sueño, HRV y ánimo que comparte el propio usuario' },
            { name: 'My body measurements', description: 'Medidas corporales que apunta el propio usuario' },
            { name: 'My progress photos', description: 'Fotos de progreso del propio usuario, privadas' },
            { name: 'My workouts', description: 'Rutinas del propio usuario: crea, ve y toca solo las suyas' },
            { name: 'My music', description: 'Conexión con la cuenta de música, playlist del entreno y canciones' },
            { name: 'Pets', description: 'Catálogo de mascotas: especies con su nombre y su estilo' },
            { name: 'Muscles', description: 'Catálogo jerárquico de músculos por grupo, parte y subparte' },
            { name: 'My pet', description: 'La mascota que ha elegido el propio usuario' },
            { name: 'My groups', description: 'Entrenamientos en grupo: invitaciones, chat y gráficas del grupo' }
        ],
        // Por defecto todas las rutas piden el token (el candado de Swagger).
        // Las rutas públicas lo quitan con security: [] en su comentario @openapi.
        security: [{ bearerAuth: [] }],
        components: {
            // Cómo se envía el token: en la cabecera Authorization: Bearer <token>.
            // En la página de Swagger se pega con el botón Authorize.
            securitySchemes: {
                bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
            },
            schemas: {
                RegisterInput: registerInput,
                LoginInput: loginInput,
                KeycloakLoginInput: keycloakLoginInput,
                RefreshInput: refreshInput,
                ForgotPasswordInput: forgotPasswordInput,
                ResetPasswordInput: resetPasswordInput,
                UserInput: userInput,
                UpdateMeInput: updateMeInput,
                ChangePasswordInput: changePasswordInput,
                DeleteMeInput: deleteMeInput,
                User: userSchema,
                ExerciseInput: exerciseInput,
                Exercise: exerciseSchema,
                WorkoutInput: workoutInput,
                WorkoutAdminInput: workoutAdminInput,
                Workout: workoutSchema,
                WorkoutPopulated: populatedWorkoutSchema,
                SessionInput: sessionInput,
                MealInput: mealInput,
                Food: foodSchema,
                Meal: mealSchema,
                BodyWeightInput: bodyWeightInput,
                FriendInput: friendInput,
                BodyWeight: bodyWeightSchema,
                SupplementInput: supplementInput,
                Supplement: supplementSchema,
                HeartRateInput: heartRateInput,
                ReadinessSignalInput: readinessSignalInput,
                ReadinessSignal: readinessSignalSchema,
                Readiness: readinessSchema,
                HeartRate: {
                    type: 'object',
                    properties: {
                        _id: storedFields._id,
                        owner: { type: 'string', example: '6ab3f2fe9c500204a7d5f8a2' },
                        bpm: { type: 'integer', example: 62 },
                        date: { type: 'string', example: '2026-12-10' },
                        createdAt: { type: 'string', format: 'date-time' }
                    }
                },
                BodyMeasurementInput: bodyMeasurementInput,
                BodyMeasurement: bodyMeasurementSchema,
                PetSpecies: petSpeciesSchema,
                PetChooseInput: petChooseInput,
                MuscleSubpart: muscleSubpartSchema,
                MusclePart: musclePartSchema,
                MuscleGroup: muscleGroupSchema,
                Session: sessionSchema,
                SessionCreated: createdSessionSchema,
                MusicConnectInput: musicConnectInput,
                MusicPlaylistInput: musicPlaylistInput,
                SessionPhoto: sessionPhotoSchema,
                SessionPhotoUpdate: sessionPhotoUpdate,
                ProgressPhoto: progressPhotoSchema
            },
            responses: {
                LoginOk: okResponse(
                    'Sesión iniciada: el access token y el usuario. El refresh token va en la cookie HttpOnly refreshToken (en el cuerpo solo con X-Client: mobile)',
                    {
                        type: 'object',
                        required: ['token', 'user'],
                        properties: {
                            token: { type: 'string' },
                            refreshToken: { type: 'string' },
                            user: userSchema
                        }
                    },
                    { token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...', refreshToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...', user: userExample }
                ),
                BadCredentials: errorResponse('El email o la contraseña no son correctos', 'Email o contraseña incorrectos'),
                Unauthorized: unauthorizedResponse('Falta el token, ha caducado o no es válido', 'El token ha caducado', 'TOKEN_EXPIRED'),
                Forbidden: errorResponse('El usuario no tiene el rol necesario', 'Necesitas el rol ADMIN'),
                UserOne: okResponse('Un usuario, con la contraseña ya quitada', { type: 'object', properties: { user: userSchema } }, { user: userExample }),
                ExerciseOne: okResponse('Un ejercicio', { type: 'object', required: ['exercise'], properties: { exercise: exerciseSchema } }, { exercise: exerciseExample }),
                WorkoutOne: okResponse(
                    'Una rutina con sus ejercicios completos',
                    { type: 'object', required: ['workout'], properties: { workout: populatedWorkoutSchema } },
                    { workout: populatedWorkoutExample }
                ),
                BadRequest: errorResponse('El id de la URL no tiene forma de id de MongoDB', 'exerciseId no es un id válido'),
                BodyWeightOne: okResponse(
                    'El peso apuntado, con su día',
                    { type: 'object', properties: { bodyWeight: bodyWeightSchema } },
                    { bodyWeight: bodyWeightExample }
                ),
                SupplementOne: okResponse(
                    'El suplemento guardado, con su dosis y su hora',
                    { type: 'object', properties: { supplement: supplementSchema } },
                    { supplement: supplementExample }
                ),
                ReadinessOne: okResponse(
                    'La readiness del día con su recomendación y los motivos',
                    { type: 'object', properties: { readiness: readinessSchema } },
                    { readiness: readinessExample }
                ),
                ReadinessSignalOne: okResponse(
                    'Las señales del día, con sus datos y su fuente',
                    { type: 'object', properties: { signal: readinessSignalSchema } },
                    { signal: readinessSignalExample }
                ),
                NotFound: errorResponse('No existe ningún recurso con ese id', 'not found'),
                Conflict: errorResponse('Ya existe otro recurso con ese email o ese nombre', 'name ya existe'),
                TooManyRequests: errorResponse('Demasiados intentos desde la misma IP; la cabecera Retry-After dice cuántos segundos esperar', 'Demasiados intentos. Espera unos minutos y vuelve a probar'),
                Unprocessable: errorResponse('El body no cumple el esquema', '"name" is required'),
                ServerError: errorResponse('Error inesperado del servidor', 'Internal server error')
            }
        }
    },
    // __dirname es src/config con npm run dev y build/config con npm start:
    // en los dos casos se leen las rutas, porque al compilar se conservan los comentarios
    apis: [
        swaggerPath(path.join(__dirname, '../routes/*.ts')),
        swaggerPath(path.join(__dirname, '../routes/*.js')),
        swaggerPath(path.join(__dirname, '../server.ts')),
        swaggerPath(path.join(__dirname, '../server.js'))
    ]
});

export default swaggerDocument;
