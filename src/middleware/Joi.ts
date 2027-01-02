import Joi, { ObjectSchema } from 'joi';
import { config } from '../config/config';

import { NextFunction, Request, Response } from 'express';

import { EXERCISE_CATEGORIES,  IExercise } from '../models/Exercise';
import { SET_TYPES, PHOTO_VISIBILITIES } from '../models/WorkoutSession';
import { DAYS_OF_WEEK } from '../models/Workout';
import { MEAL_TIMES } from '../models/Meal';
import { MUSCLE_SUBPART_IDS } from '../data/muscles';
import { PET_SPECIES_IDS } from '../data/pets';
import { IUser, USER_ROLES, USER_SEXES, USERNAME_PATTERN } from '../models/User';
import { checkPassword } from '../utils/passwordRules';
import { MEASURES } from '../models/BodyMeasurement';

// Regla de contraseña segura para Joi: usa checkPassword y, si el body trae nombre o email,
// tambien comprueba que la contraseña no los contenga
const strongPassword = (value: string, helpers: Joi.CustomHelpers) => {
    const body = helpers.state.ancestors[0] ?? {};
    const message = checkPassword(value, body);

    return message ? helpers.message({ custom: message }) : value;
};

// Funcion que se encarga de validar los datos que llegan en una petición
// Recibe un esquema de Joi y comprueba que el body cumple sus condiciones
export const ValidateJoi = (schema: ObjectSchema) => {
    return async (req: Request, res: Response, next: NextFunction) => {
        try {
            // Si la peticion no trae body (o trae un tipo que Express no lee, como texto plano),
            // req.body llega como undefined. Lo tratamos como un objeto vacio: asi Joi responde 422 diciendo
            // que campos faltan, en vez de que el controlador falle al leer req.body.email (500)
            req.body = req.body ?? {};

            // Comprobamos que los datos del body cumplen el esquema
            await schema.validateAsync(req.body);

            // Si la validacion es correcta continuamos con la siguiente funcion
            next();
        } catch (error) {
            // Si los datos no son validos pasamos el error al siguiente middleware
            next(error);
        }
    };
};

// Un id de MongoDB tiene 24 caracteres hexadecimales
// Esta expresion nos sirve para comprobar que tiene el formato correcto
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

// Un dia en formato AAAA-MM-DD que existe de verdad (el 2026-02-30 no vale)
const validDay = (value: string, helpers: Joi.CustomHelpers) => {
    const date = new Date(`${value}T00:00:00.000Z`);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        return helpers.error('any.invalid');
    }

    return value;
};

// Rango razonable para apuntar una comida: hasta 3 años atras y hasta 7 dias adelante
// (cubre zonas horarias UTC+14 y planificacion semanal, pero rechaza errores como 2030-01-01 o hace 4 años)
const MAX_MEAL_PAST_YEARS = 3;
const MAX_MEAL_FUTURE_DAYS = 7;

const mealDateBounds = () => {
    const now = new Date();
    const min = new Date(Date.UTC(now.getUTCFullYear() - MAX_MEAL_PAST_YEARS, now.getUTCMonth(), now.getUTCDate()));
    const max = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + MAX_MEAL_FUTURE_DAYS));

    return { minDay: min.toISOString().slice(0, 10), maxDay: max.toISOString().slice(0, 10) };
};

// Fecha valida y dentro del rango permitido para apuntar comidas
const validMealDay = (value: string, helpers: Joi.CustomHelpers) => {
    const checked = validDay(value, helpers);

    if (checked !== value) {
        return checked;
    }

    const { minDay, maxDay } = mealDateBounds();

    if (value < minDay || value > maxDay) {
        return helpers.message({
            custom: `La fecha de la comida debe estar entre ${minDay} y ${maxDay}`
        });
    }

    return value;
};

// Techo razonable para el peso corporal en kg (igual que en el perfil de usuario)
const MAX_BODY_WEIGHT_KG = 400;

// Las cinco medidas del cuerpo, cada una entre 10 y 300 cm. Ninguna es obligatoria por si sola
const bodyMeasures = Object.fromEntries(MEASURES.map((name) => [name, Joi.number().min(10).max(300)]));

// Hora del recordatorio de un suplemento, en 24 h y con dos cifras (HH:MM). Una hora que no existe
// (25:00) o escrita de otra forma (7:30) responde 422. Vacía cuenta como "sin recordatorio": un campo
// de texto que la app deja en blanco no es una hora
const reminderTime = Joi.string().trim().empty('').pattern(/^([01]\d|2[0-3]):[0-5]\d$/);

// Parametros que comparten todos los listados: pagina, elementos por pagina y texto a buscar.
// Joi convierte los textos de la URL ("2") a numero (2) y rellena los valores por defecto.
const listQuery = {
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(10),
    search: Joi.string().trim().max(100).allow('')
};

// Parametros para ordenar: la columna (solo las permitidas) y el sentido (asc o desc)
const sortQuery = (fields: string[]) => ({
    // La columna tiene que ser una de la lista
    sort: Joi.string().valid(...fields),
    // Si no se pone, ordena de menor a mayor
    order: Joi.string().valid('asc', 'desc').default('asc')
});

// Valida los parametros de la URL (?page=2&search=ana).
// En Express 5 req.query es de solo lectura, asi que dejamos el resultado ya
// validado y convertido en res.locals.query para que lo lea el controlador.
export const ValidateQuery = (schema: ObjectSchema) => {
    return async (req: Request, res: Response, next: NextFunction) => {
        try {
            res.locals.query = await schema.validateAsync(req.query);
            next();
        } catch (error) {
            // Joi lanza un error con details: el ErrorHandler lo convierte en un 422
            next(error);
        }
    };
};

// Funcion que comprueba el id que llega en los parametros de la URL
// Si no tiene el formato de un id de MongoDB devolvemos un error 400
export const ValidateId = (paramName: string) => {
    return (req: Request, res: Response, next: NextFunction) => {
        // Cogemos el parametro de la URL usando el nombre que hemos recibido
        const id = req.params[paramName];

        // Comprobamos que existe y que tiene el formato correcto
        if (typeof id !== 'string' || !OBJECT_ID.test(id)) {
            // Si no es valido devolvemos un error de peticion incorrecta
            return res.status(400).json({ message: `${paramName} no es un id válido` });
        }

        // Si el id es correcto continuamos con la siguiente funcion
        next();
    };
};

// Cuerpo del borrado multiple: lista de ids de MongoDB, sin repetidos (maximo 100 de una vez)
const bulkIds = Joi.object({
    ids: Joi.array().items(Joi.string().pattern(OBJECT_ID)).min(1).max(100).unique().required()
});

// Los ejercicios con el mismo numero forman una superserie
const supersetGroup = Joi.number().integer().min(1).example(1);

// Subparte muscular opcional de una serie: debe ser el id de una subparte del catálogo de músculos.
// Si llega una subparte que no existe o un grupo genérico como ARMS, responde 422 en español
const muscleSubpart = Joi.string()
    .valid(...MUSCLE_SUBPART_IDS)
    .messages({
        'any.only': 'Esa subparte muscular no existe en el catálogo de músculos',
        'string.empty': 'Esa subparte muscular no existe en el catálogo de músculos',
        'string.base': 'La subparte muscular debe ser un texto válido del catálogo'
    });

// Un ejercicio de una rutina: id del ejercicio del catalogo y sus series y repeticiones (enteros desde 1)
const workoutExercise = Joi.object({
    exercise: Joi.string().pattern(OBJECT_ID).required().example('6ab2d1ad9ada2730451295a7'),
    sets: Joi.number().integer().min(1).required().example(4),
    reps: Joi.number().integer().min(1).required().example(10),
    supersetGroup
});

// Una superserie de una rutina lleva entre 2 y 4 ejercicios
const checkSupersets: Joi.CustomValidator = (exercises: { supersetGroup?: number }[], helpers) => {
    const sizes = new Map<number, number>();

    for (const { supersetGroup: group } of exercises) {
        if (group !== undefined) sizes.set(group, (sizes.get(group) ?? 0) + 1);
    }

    return [...sizes.values()].every((size) => size >= 2 && size <= 4) ? exercises : helpers.message({ custom: 'Una superserie lleva entre 2 y 4 ejercicios' });
};

// Lista de ejercicios de una rutina; el orden del array es el orden de la rutina
const workoutExercises = Joi.array().items(workoutExercise).custom(checkSupersets).example([{ exercise: '6ab2d1ad9ada2730451295a7', sets: 4, reps: 10 }]);

// Dueño de una rutina: id de un usuario
const workoutOwner = Joi.string().pattern(OBJECT_ID).example('6ab2d1ad9ada2730451295a7');

// Esquema para crear una rutina
const workoutCreate = Joi.object({
    // El nombre es obligatorio
    name: Joi.string().trim().required().example('Pierna'),

    // La descripcion es opcional y puede ser un string vacio
    description: Joi.string().allow('').optional().example('Rutina de pierna'),

    // Los dias son opcionales (pueden ser una lista vacia), sin repetidos
    days: Joi.array().items(Joi.string().valid(...DAYS_OF_WEEK)).unique().example(['MONDAY', 'THURSDAY']),

    // Los ejercicios son opcionales. El orden de la lista es el orden de la rutina
    exercises: workoutExercises
});

// Esquema para actualizar una rutina
const workoutUpdate = Joi.object({
    // El nombre es obligatorio tambien al actualizar
    name: Joi.string().trim().required(),

    // El resto de campos son opcionales
    description: Joi.string().allow('').optional(),
    days: Joi.array().items(Joi.string().valid(...DAYS_OF_WEEK)).unique(),
    exercises: workoutExercises
});

// El archivo que se importa es el que da GET /users/me/export. Solo se exige lo que hace falta para guardar
// las rutinas; lo demas que traiga (perfil, ids, dueño, fechas) se acepta y se ignora
const importFile = Joi.object({
    // Del perfil solo se usa el objetivo semanal; lo demas se ignora
    profile: Joi.object({ weeklyGoal: Joi.number().integer().min(1).max(7) }).unknown(true),

    routines: Joi.array()
        .items(
            Joi.object({
                name: Joi.string().trim().required(),
                description: Joi.string().allow('').optional(),
                days: Joi.array().items(Joi.string().valid(...DAYS_OF_WEEK)).unique(),
                exercises: Joi.array().items(workoutExercise.unknown(true))
            }).unknown(true)
        )
        .required(),

    // Los entrenamientos son opcionales. El ejercicio llega como id o como { _id, name }, que es como lo da el export
    sessions: Joi.array().items(
        Joi.object({
            startedAt: Joi.date().iso().required(),
            finishedAt: Joi.date().iso().required(),
            note: Joi.string().allow('').max(500),
            rating: Joi.number().integer().min(1).max(5),
            location: Joi.string().trim().allow('').max(120),
            coordinates: Joi.object({
                latitude: Joi.number().min(-90).max(90).required(),
                longitude: Joi.number().min(-180).max(180).required(),
                address: Joi.string().trim().max(200).empty(''),
                placeId: Joi.string().trim().max(120).empty('')
            }).unknown(true),
            soreness: Joi.array().items(
                Joi.object({ category: Joi.string().valid(...EXERCISE_CATEGORIES).required(), level: Joi.number().integer().min(1).max(5).required() }).unknown(true)
            ),
            exercises: Joi.array().items(
                Joi.object({
                    exercise: Joi.alternatives().try(
                        Joi.string().pattern(OBJECT_ID),
                        Joi.object({ _id: Joi.string().pattern(OBJECT_ID).required() }).unknown(true)
                    ).required(),
                    sets: Joi.array().items(
                        Joi.object({
                            reps: Joi.number().integer().min(1).required(),
                            weight: Joi.number().min(0).required(),
                            rpe: Joi.number().integer().min(1).max(10),
                            note: Joi.string().trim().max(200),
                            type: Joi.string().valid(...SET_TYPES),
                            muscleSubpart
                        }).unknown(true)
                    ),
                    supersetGroup
                }).unknown(true)
            )
        }).unknown(true)
    ),

    // Los pesos tambien son opcionales: kilos mayores que 0 y hasta 400, y un dia que existe de verdad
    bodyWeights: Joi.array().items(
        Joi.object({
            weightKg: Joi.number().greater(0).max(MAX_BODY_WEIGHT_KG).required(),
            date: Joi.string().custom(validDay).required()
        }).unknown(true)
    ),

    // Las medidas corporales, tambien opcionales: al menos una en cada registro
    bodyMeasurements: Joi.array().items(
        Joi.object({ ...bodyMeasures, date: Joi.string().custom(validDay).required() }).or(...MEASURES).unknown(true)
    )
}).unknown(true);

// Aqui tenemos todos los esquemas de validacion que utilizamos en la aplicacion
export const Schemas = {
    // Importar mis datos desde el archivo del export
    importFile,
    // Borrado multiple (lo usan las tres entidades)
    bulkDelete: bulkIds,
        // Validaciones de los parametros de la URL de los listados
    query: {
        // El export de mis datos: los formatos que existen hoy
        export: Joi.object({
            format: Joi.string().valid('json', 'csv').default('json')
        }),
        // La readiness de un dia (AAAA-MM-DD). Opcional: por defecto hoy
        readiness: Joi.object({
            date: Joi.string().custom(validDay)
        }),
        exercise: Joi.object({
            ...listQuery,
            category: Joi.string().valid(...EXERCISE_CATEGORIES),
            // Columnas por las que se pueden ordenar los ejercicios
            ...sortQuery(['name', 'category'])
        }),
        workout: Joi.object({
            ...listQuery,
            // Rutinas que incluyen este dia de la semana
            day: Joi.string().valid(...DAYS_OF_WEEK),
            // Solo las rutinas de este usuario (id del dueño)
            owner: Joi.string().pattern(OBJECT_ID),
            // Columnas por las que se pueden ordenar las rutinas
            ...sortQuery(['name', 'description'])
        }),
        // Los alimentos se buscan por nombre y llevan pagina y limite
        food: Joi.object({
            ...listQuery
        }),
        // Las comidas de un dia: la fecha es opcional (si no se envia, hoy)
        meal: Joi.object({
            date: Joi.string().custom(validDay)
        }),
        // Los entrenamientos solo tienen pagina y limite
        session: Joi.object({
            page: listQuery.page,
            limit: listQuery.limit
        }),
        // Dias entrenados de un mes: month con formato AAAA-MM (mes de 01 a 12)
        sessionDays: Joi.object({
            month: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).required()
        }),
        // Comparacion con una amiga: los ultimos dias a comparar (entre 1 y 365; si no se manda, 30)
        compare: Joi.object({
            days: Joi.number().integer().min(1).max(365).default(30)
        }),
        // Periodo de los musculos trabajados: fechas ISO, y el from tiene que ser anterior al to
        muscles: Joi.object({
            from: Joi.date().iso().required(),
            to: Joi.date().iso().greater(Joi.ref('from')).required()
        }),
        user: Joi.object({
            ...listQuery,
            // Los usuarios solo se pueden ordenar por nombre
            ...sortQuery(['name'])
        })
    },
    // Validaciones de las rutas de autenticacion
    auth: {
        // Registro: nombre, email y contraseña.
        // No se acepta role: si alguien lo envia, Joi lo rechaza porque no esta en el esquema.
        // Asi nadie puede registrarse a si mismo como admin; todo usuario nuevo es user.
        register: Joi.object<IUser>({
            name: Joi.string().trim().required().example('Ana'),
            email: Joi.string().email().required().example('ana@example.com'),
            password: Joi.string().custom(strongPassword).required().example('seminari7'),
            // El sexo declarado al registrarse, opcional: solo valen 'hombre' y 'mujer'.
            // Un valor distinto responde 422, y si no se envia la cuenta se crea sin ese dato
            sex: Joi.string().valid(...USER_SEXES).messages({ 'any.only': 'El sexo debe ser hombre o mujer' }).example('mujer')
        }),

        // Login: el email y la contraseña. Aqui no se comprueba la longitud de la contraseña:
        // si es incorrecta, el servidor responde 401 igualmente
        login: Joi.object<IUser>({
            email: Joi.string().email().required().example('admin@example.com'),
            password: Joi.string().required().example('seminari7')
        }),

        // Entrar con Keycloak: el access token que Keycloak da al cliente
        keycloak: Joi.object<{ accessToken: string }>({
            accessToken: Joi.string().required().example('eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...')
        }),

        // Refresh: el refresh token que se recibio al hacer login. Un navegador no lo manda en el
        // cuerpo (va en la cookie), solo la app: por eso aqui es opcional. Sin ninguno de los dos, el
        // controlador responde 401 a un navegador y 422 a la app (con refreshMobile)
        refresh: Joi.object<{ refreshToken?: string }>({
            refreshToken: Joi.string()
        }),
        refreshMobile: Joi.object<{ refreshToken: string }>({
            refreshToken: Joi.string().required()
        }),

        // Recuperar la contraseña, paso 1: el email de la cuenta
        forgotPassword: Joi.object({
            email: Joi.string().email().required().example('ana@example.com')
        }),

        // Recuperar la contraseña, paso 2: el token que llego por correo y la contraseña nueva
        resetPassword: Joi.object({
            token: Joi.string().required().example('9f2c0a5e7b1d4c8e6a3f0b2d5c7e9a1b4d6f8a0c2e4b6d8f0a1c3e5b7d9f1a3c'),
            newPassword: Joi.string().custom(strongPassword).required().example('seminari8-nueva')
        })
    },

    // Validaciones relacionadas con los ejercicios
    exercise: {
        myCreate: Joi.object({
            name: Joi.string().trim().min(1).max(100).required().example('Extensión de tríceps en polea'),
            nameEn: Joi.string().trim().max(100),
            category: Joi.string().valid(...EXERCISE_CATEGORIES).required().example('ARMS'),
            muscle: Joi.string().trim().max(100),
            equipment: Joi.string().trim().max(100),
            instructions: Joi.array().items(Joi.string().trim().max(500)).max(20),
            mediaUrl: Joi.string().uri({ scheme: ['http', 'https'] }).allow(null)
        }),
        // Esquema que se utiliza cuando queremos crear un ejercicio
        create: Joi.object<IExercise>({
            // El nombre es obligatorio y debe ser un texto
            name: Joi.string().trim().required().example('Press de banca'),

            // El nombre en ingles es opcional
            nameEn: Joi.string().trim().example('Bench press'),

            // El nombre en catalan es opcional (el importador lo traduce; aqui un ADMIN lo corrige)
            nameCa: Joi.string().trim().example('Press de banca'),

            // La categoria es obligatoria y solo puede ser una de las permitidas
            category: Joi.string().valid(...EXERCISE_CATEGORIES).required().example('CHEST'),

            // Cuanto cuesta el ejercicio (MET), opcional: sirve para calcular las calorias
            met: Joi.number().min(1).max(15).example(6)
        }),

        // Esquema que se utiliza para actualizar un ejercicio
        update: Joi.object<IExercise>({
            // Estos campos son obligatorios tambien al actualizar
            name: Joi.string().trim().required(),
            nameEn: Joi.string().trim(),
            nameCa: Joi.string().trim(),
            category: Joi.string().valid(...EXERCISE_CATEGORIES).required(),
            met: Joi.number().min(1).max(15)
        })
    },

    // Validaciones relacionadas con las rutinas (las usan tanto el ADMIN como el propio usuario)
    workout: {
        // Esquema que se utiliza cuando el usuario crea una rutina. El dueño no se envia: es el usuario del token
        create: workoutCreate,

        // Esquema que se utiliza para actualizar una rutina (nombre, ejercicios, orden, series, repeticiones y dias)
        update: workoutUpdate,

        // Esquema para cambiar solo el orden de los ejercicios de una rutina
        reorder: Joi.object({
            exerciseIds: Joi.array().items(Joi.string().pattern(OBJECT_ID)).required().example(['6ab2d1ad9ada2730451295a7'])
        }),

        // Igual que los anteriores, pero el ADMIN tambien puede indicar el dueño (owner) de la rutina
        adminCreate: workoutCreate.keys({ owner: workoutOwner }),
        adminUpdate: workoutUpdate.keys({ owner: workoutOwner })
    },

    // Validaciones de los amigos del usuario
    friend: {
        // Se busca por nombre de usuario (con o sin @). El email se sigue aceptando para clientes sin actualizar
        create: Joi.object({
            username: Joi.string().trim().max(21).example('ana'),
            email: Joi.string().email().example('ana@example.com')
        }).xor('username', 'email')
    },

    // Validaciones de los entrenamientos en grupo
    group: {
        // Crear un grupo: el nombre es obligatorio y la fecha opcional
        create: Joi.object({
            name: Joi.string().trim().max(60).required().example('Pierna del sábado'),
            date: Joi.date().iso(),
            // La rutina del grupo (opcional): el id de una rutina del propietario
            workout: Joi.string().pattern(OBJECT_ID).example('6ab2d1ad9ada2730451295a7')
        }),
        // Invitar a alguien por su nombre de usuario (con o sin @)
        invite: Joi.object({
            username: Joi.string().trim().max(21).required().example('ana')
        }),
        // Un mensaje del chat
        message: Joi.object({
            text: Joi.string().trim().max(500).required().example('¿Quedamos a las 7?')
        })
    },

    // Validaciones de las comidas que apunta el usuario
    meal: {
        estimate: Joi.object({
            // Texto corto que describe lo que ha comido; limita el tamaño del prompt enviado al proveedor.
            description: Joi.string().trim().min(3).max(config.helmcode.maxDescription).required().example('Un plato de pasta boloñesa')
        }),
        create: Joi.object({
            // El alimento, por su id (sale de GET /foods)
            food: Joi.string().pattern(OBJECT_ID).required().example('6ab2d1ad9ada2730451295a7'),
            // Los gramos que ha comido
            grams: Joi.number().greater(0).max(5000).required().example(150),
            // El dia (AAAA-MM-DD), dentro de un rango razonable. Opcional: si no se envia, es hoy
            date: Joi.string().custom(validMealDay).example('2026-12-02'),
            // Desayuno, comida, cena o snack. Opcional: si no se envia, es snack
            mealTime: Joi.string().valid(...MEAL_TIMES).example('comida')
        }),
        batchCreate: Joi.object({
            // Guarda de una vez los alimentos que la persona ha revisado y confirmado.
            items: Joi.array().items(Joi.object({
                food: Joi.string().pattern(OBJECT_ID).example('6ab2d1ad9ada2730451295a7'),
                estimateToken: Joi.string().max(4096),
                grams: Joi.number().greater(0).max(5000).required().example(150)
            }).xor('food', 'estimateToken')).min(1).max(8).required(),
            date: Joi.string().custom(validMealDay).example('2026-12-02'),
            mealTime: Joi.string().valid(...MEAL_TIMES).example('comida')
        })
    },

    // Validaciones de la mascota que elige el usuario
    pet: {
        // La especie debe ser el id de una especie del catalogo estatico (src/data/pets.ts).
        // Una especie que no existe responde 422 con mensaje en español
        choose: Joi.object({
            species: Joi.string()
                .valid(...PET_SPECIES_IDS)
                .required()
                .messages({ 'any.only': 'Esa especie no existe en el catalogo de mascotas' })
                .example('dragon')
        })
    },

    // Validaciones del peso corporal que apunta el usuario
    bodyWeight: {
        create: Joi.object({
            // El peso en kg. Cero, negativo o mas de 400 no valen (responde 422)
            weightKg: Joi.number()
                .greater(0)
                .max(MAX_BODY_WEIGHT_KG)
                .required()
                .messages({
                    'number.greater': 'El peso corporal debe ser mayor que 0 kg',
                    'number.max': `El peso corporal no puede superar los ${MAX_BODY_WEIGHT_KG} kg`
                })
                .example(78.5),
            // El dia del pesaje (AAAA-MM-DD). Opcional: si no se envia, es hoy
            date: Joi.string().custom(validDay).example('2026-12-02')
        })
    },

    // Validaciones de los suplementos que apunta el usuario: nombre, dosis y hora del recordatorio
    supplement: {
        create: Joi.object({
            // El nombre es obligatorio; la dosis, la hora y la nota son opcionales
            name: Joi.string().trim().min(1).max(80).required().example('Creatina'),
            // Texto libre: cada suplemento se toma de una forma ("5 g", "1 capsula"). Vacío es lo mismo
            // que no enviarlo, así que al actualizar con "" el campo se borra
            dose: Joi.string().trim().empty('').max(80).example('5 g'),
            // Hora del recordatorio en 24 h. Sin ella, el suplemento no recuerda nada
            reminderTime: reminderTime.example('08:30'),
            notes: Joi.string().trim().empty('').max(300).example('En ayunas')
        })
    },

    // Señales del dia para la readiness: al menos una de sueño, HRV o animo
    readinessSignal: {
        save: Joi.object({
            sleepHours: Joi.number().min(0).max(24).example(7),
            hrvMs: Joi.number().min(0).max(500).example(62),
            mood: Joi.number().integer().min(1).max(5).example(4),
            source: Joi.string().valid('HEALTH_CONNECT', 'APPLE_HEALTH', 'MANUAL').example('MANUAL'),
            date: Joi.string().custom(validDay).example('2026-12-28')
        }).or('sleepHours', 'hrvMs', 'mood')
    },

    // Pulsaciones: entero de 30 a 220
    heartRate: {
        create: Joi.object({
            bpm: Joi.number().integer().min(30).max(220).required().example(62),
            date: Joi.string().custom(validDay).example('2026-12-10')
        })
    },

    // Validaciones de las medidas corporales que apunta el usuario
    bodyMeasurement: {
        create: Joi.object({
            ...bodyMeasures,
            // El dia de las medidas (AAAA-MM-DD). Opcional: si no se envia, es hoy
            date: Joi.string().custom(validDay).example('2026-12-02')
        }).or(...MEASURES)
    },

    // Quien ve una foto de un entrenamiento
    sessionPhoto: {
        // Va junto al archivo; si no se envia, solo la ve su dueño
        upload: Joi.object({ visibility: Joi.string().valid(...PHOTO_VISIBILITIES) }),
        update: Joi.object({ visibility: Joi.string().valid(...PHOTO_VISIBILITIES).required().example('FRIENDS') })
    },

    // Validaciones relacionadas con los entrenamientos realizados
    session: {
        // Esquema que se utiliza para guardar un entrenamiento terminado. El usuario es el del token
        create: Joi.object({
            // La rutina es opcional: no se envia si el entrenamiento empezo de cero
            workout: Joi.string().pattern(OBJECT_ID).example('6ab2d1ad9ada2730451295a7'),

            // Fechas de inicio y fin. El fin no puede ser antes que el inicio
            startedAt: Joi.date().iso().required().example('2026-11-17T18:00:00.000Z'),
            finishedAt: Joi.date().iso().min(Joi.ref('startedAt')).required().example('2026-11-17T19:05:00.000Z'),

            // Como se sintio: una nota de hasta 500 caracteres y una valoracion de 1 a 5. Las dos son opcionales
            note: Joi.string().trim().max(500).example('Me molestó el hombro en el press'),
            rating: Joi.number().integer().min(1).max(5).example(4),

            // Donde se entreno (gimnasio, parque de calistenia, calle, ruta de running...). Opcional y libre
            location: Joi.string().trim().max(120).empty('').example('Parque de calistenia'),

            // Ubicacion real del sitio donde se entreno (para el mapa). Opcional; el 0 es una coordenada valida
            coordinates: Joi.object({
                latitude: Joi.number().min(-90).max(90).required().example(41.3948).messages({
                    'number.base': 'La latitud tiene que ser un número',
                    'number.min': 'La latitud tiene que estar entre -90 y 90',
                    'number.max': 'La latitud tiene que estar entre -90 y 90',
                    'any.required': 'Falta la latitud'
                }),
                longitude: Joi.number().min(-180).max(180).required().example(2.1596).messages({
                    'number.base': 'La longitud tiene que ser un número',
                    'number.min': 'La longitud tiene que estar entre -180 y 180',
                    'number.max': 'La longitud tiene que estar entre -180 y 180',
                    'any.required': 'Falta la longitud'
                }),
                address: Joi.string().trim().max(200).empty('').example('Av. Diagonal 440, Barcelona'),
                placeId: Joi.string().trim().max(120).empty('').example('ChIJ5TCOcRaYpBIRCmZHTz37sEQ')
            }),

            // Molestias musculares: cada grupo (una categoria de ejercicio) con su nivel, de 0 (ninguna) a 5 (mucho).
            // Un grupo no puede salir dos veces. Los de nivel 0 no se guardan
            soreness: Joi.array()
                .items(
                    Joi.object({
                        category: Joi.string().valid(...EXERCISE_CATEGORIES).required().example('CHEST'),
                        level: Joi.number().integer().min(0).max(5).required().example(4)
                    })
                )
                .unique('category'),

            // Ejercicios hechos, cada uno con sus series (repeticiones y peso en kg)
            exercises: Joi.array().items(
                Joi.object({
                    exercise: Joi.string().pattern(OBJECT_ID).required().example('6ab2d1ad9ada2730451295a7'),
                    sets: Joi.array()
                        .items(Joi.object({
                            reps: Joi.number().integer().min(1).required().example(10),
                            weight: Joi.number().min(0).required().example(60),
                            // El RPE se puede omitir; si se indica va de 1 a 10
                            rpe: Joi.number().integer().min(1).max(10).example(8),
                            // Nota de texto breve opcional para una serie
                            note: Joi.string().trim().max(200).example('Me costó estabilizarme'),
                            // Opcional: sin tipo es NORMAL
                            type: Joi.string().valid(...SET_TYPES).example('WARMUP'),
                            // Opcional: subparte concreta del catálogo de músculos sobre la que se anotó la serie
                            muscleSubpart: muscleSubpart.example('braquial-cabeza-larga')
                        }))
                        .required(),
                    // En un entrenamiento no se exige la pareja: si Marta se salta un ejercicio, no se envia
                    supersetGroup,
                    // Opcional: la altura a la que se dejo la maquina de ese ejercicio. Cero es válido
                    // (la maquina se dejo abajo del todo); sin ella, el campo no se guarda
                    height: Joi.number().min(0).max(500).example(7)
                })
            )
        })
    },

    // Validaciones de la musica del usuario (conectar con Spotify y elegir la playlist del entreno)
    music: {
        // Conectar: el codigo de autorizacion que Spotify devolvio a la app y su redirectUri.
        // Vacio, ausente o que no es texto responde 422 (no se llega a llamar a Spotify)
        connect: Joi.object({
            code: Joi.string().trim().min(1).max(1000).required().example('AQBx7f...'),
            redirectUri: Joi.string().trim().min(1).max(500).required().example('spotter://callback')
        }),

        // Elegir la playlist del entreno: el id de la playlist en Spotify
        playlist: Joi.object({
            playlistId: Joi.string().trim().min(1).max(200).required().example('37i9dQZF1DXcBWIGoYBM5M')
        })
    },

    // Validaciones relacionadas con los usuarios del backoffice
    user: {
        // Esquema que se utiliza cuando un admin crea un usuario
        create: Joi.object<IUser>({
            // El nombre y el email son obligatorios
            name: Joi.string().trim().required().example('Ana'),
            email: Joi.string().email().required().example('ana@example.com'),

            // La contraseña es obligatoria al crear y tiene que tener al menos 8 caracteres
            password: Joi.string().custom(strongPassword).required().example('seminari7'),

            // El rol es opcional: si no se indica, el modelo asigna USER
            role: Joi.string().valid(...USER_ROLES).example('USER')
        }),

        // Esquema que se utiliza para actualizar un usuario.
        // La contraseña es opcional: si no llega, el hook pre-save no la vuelve a cifrar
        update: Joi.object<IUser>({
            // Estos campos son obligatorios tambien al actualizar
            name: Joi.string().trim().required(),
            email: Joi.string().email().required(),

            // El resto de campos son opcionales
            password: Joi.string().custom(strongPassword),
            role: Joi.string().valid(...USER_ROLES)
        }),

        // Esquema para que un usuario edite su propio perfil: nombre y/o email, pero al menos uno.
        // El rol no esta aqui, asi que si alguien lo envia Joi lo rechaza (nadie se asciende a si mismo)
        updateMe: Joi.object({
            name: Joi.string().trim().example('Marta'),
            username: Joi.string().trim().lowercase().pattern(USERNAME_PATTERN).example('martafit'),
            email: Joi.string().email().example('marta@example.com'),
            // Peso en kg, para calcular las calorias de los entrenamientos
            weightKg: Joi.number().min(20).max(400).example(62),
            // Objetivo de calorias al dia (entero, de 500 a 10000)
            calorieGoal: Joi.number().integer().min(500).max(10000).example(2500),
            // Objetivo de peso corporal en kg (de 20 a 400). Con null se quita
            weightGoalKg: Joi.number().min(20).max(400).allow(null).example(64),
            // Objetivo de entrenos por semana (entero, de 1 a 7)
            weeklyGoal: Joi.number().integer().min(1).max(7).example(4)
        }).min(1),

        // Esquema para cambiar mi contraseña: hay que dar la actual y la nueva, de 8 caracteres o mas
        changePassword: Joi.object({
            currentPassword: Joi.string().required().example('seminari7'),
            newPassword: Joi.string().custom(strongPassword).required().example('seminari8-nueva')
        }),

        // Esquema para borrar mi cuenta: la contraseña actual es la confirmación de que es él
        deleteMe: Joi.object({
            password: Joi.string().required().example('seminari7')
        })
    }
};
