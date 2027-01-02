import express from 'express';
import helmet from 'helmet';
import http from 'http';
import mongoose from 'mongoose';
import { config } from './config/config';
import cookieParser from 'cookie-parser';
import { Cors } from './middleware/Cors';
import Logging from './library/Logging';
import Logger from './middleware/Logger';
import ErrorHandler from './middleware/ErrorHandler';
import { initSocket } from './socket';
import { startCatalogSync } from './services/CatalogSyncService';
import { VerifyToken } from './middleware/VerifyToken';
import authRoutes from './routes/Auth';
import sharedRoutes from './routes/Shared';
import { SharedLimiter } from './middleware/RateLimit';
import exerciseRoutes from './routes/Exercise';
import workoutRoutes from './routes/Workout';
import workoutTemplateRoutes from './routes/WorkoutTemplate';
import myWorkoutRoutes from './routes/MyWorkouts';
import myExerciseRoutes from './routes/MyExercises';
import sessionRoutes from './routes/Session';
import achievementRoutes from './routes/Achievement';
import progressRoutes from './routes/Progress';
import foodRoutes from './routes/Food';
import mealRoutes from './routes/Meal';
import bodyWeightRoutes from './routes/BodyWeight';
import supplementRoutes from './routes/Supplement';
import bodyMeasurementRoutes from './routes/BodyMeasurement';
import heartRateRoutes from './routes/HeartRate';
import readinessSignalRoutes from './routes/ReadinessSignal';
import readinessRoutes from './routes/Readiness';
import friendRoutes from './routes/Friend';
import musicRoutes from './routes/Music';
import groupRoutes from './routes/Group';
import progressPhotoRoutes from './routes/ProgressPhoto';
import petCatalogRoutes from './routes/Pets';
import muscleCatalogRoutes from './routes/Muscles';
import myPetRoutes from './routes/MyPet';

import { fillMissingUsernames } from './services/UserService';
import { dropOldNameIndex } from './services/ExerciseService';
import { startPendingDeletionRetries } from './services/PendingDeletionService';

import swaggerUi from 'swagger-ui-express'; // permite mostrar Swagger en el navegador.
import swaggerDocument from './config/swagger'; // importa el documento que hemos creado en swagger.ts
const router = express();
import userRoutes from './routes/Users';

/** Connect to Mongo */
mongoose
    .connect(config.mongo.url, { retryWrites: true, w: 'majority' })
    .then(async () => {
        Logging.info('Mongo connected successfully.');

        const filled = await fillMissingUsernames();

        if (filled > 0) {
            Logging.info(`Nombres de usuario puestos a ${filled} cuentas`);
        }

        if (await dropOldNameIndex()) {
            Logging.info('Quitado el indice antiguo del nombre de los ejercicios');
        }

        // Los archivos que no se pudieron borrar del servidor de ficheros se reintentan ahora y cada hora
        startPendingDeletionRetries();

        StartServer();
    })
    .catch((error) => Logging.error(error));

/** Only Start Server if Mongoose Connects */
const StartServer = () => {
    // Si hay un proxy delante (Caddy), se le dice cuantos son para leer bien la IP del cliente
    if (config.security.trustProxy > 0) {
        router.set('trust proxy', config.security.trustProxy);
    }

    // Cabeceras de seguridad (y quita X-Powered-By)
    router.use(helmet());

    // En produccion, CORS abierto a cualquier origen no es lo normal: se avisa
    if (process.env.NODE_ENV === 'production' && config.cors.origin === '*') {
        Logging.warning('CORS_ORIGIN es * en produccion: pon el origen de la web en el .env');
    }

    // Sin la clave de Helmcode la estimación de comidas con IA responde 503: se avisa de cómo ponerla
    if (!config.helmcode.apiKey) {
        Logging.warning('Falta HELMCODE_API_KEY: la estimacion de comidas con IA no funcionara. Pide la clave al equipo y ponla en tu .env');
    }

    // Sin las credenciales de Spotify las rutas de musica que hablan con Spotify responden 503: se avisa
    if (!config.spotify.clientId || !config.spotify.clientSecret) {
        Logging.warning('Falta SPOTIFY_CLIENT_ID o SPOTIFY_CLIENT_SECRET: conectar la cuenta de musica no funcionara. Ponlas en tu .env');
    }

    router.use(Logger);

    router.use(express.urlencoded({ extended: true }));
    router.use(express.json());
    router.use(cookieParser());

    /** CORS */
    router.use(Cors);

    /** Routes */
    // Publicas: registro, login y refresh
    router.use('/auth', authRoutes);

    // Publica y de solo lectura: un entrenamiento compartido con un enlace. Sin token, y con limite por IP
    router.use('/shared', SharedLimiter, sharedRoutes);

    // Protegidas: VerifyToken comprueba el token (401 si falta o no vale) y deja el usuario
    // en req.user. La lectura de ejercicios y rutinas esta abierta a cualquier sesion: los
    // servicios ya devuelven solo los elementos activos a quien no es ADMIN (tarjeta SE-07).
    // Las escrituras siguen siendo solo de ADMIN y eso se comprueba en cada router.
    router.use('/exercises', VerifyToken, exerciseRoutes);
    router.use('/workouts', VerifyToken, workoutRoutes);
    // Plantillas de rutina: las ve cualquier sesion y las copia un USER a sus rutinas
    router.use('/workout-templates', VerifyToken, workoutTemplateRoutes);
    // La lista de usuarios (solo id y nombre) la puede consultar cualquier usuario autenticado.
    // Las escrituras (POST y PUT) y el detalle por id son solo para ADMIN, y eso se comprueba
    // en src/routes/Users.ts, porque aquí el montaje es el mismo para todas las rutas del router.
    // Las rutinas del propio usuario van ANTES que /users: asi "me" no se confunde con un :userId.
    router.use('/users/me/workouts', VerifyToken, myWorkoutRoutes);
    router.use('/users/me/exercises', VerifyToken, myExerciseRoutes);
    router.use('/users/me/sessions', VerifyToken, sessionRoutes);
    router.use('/users/me/progress', VerifyToken, progressRoutes);
    router.use('/users/me/achievements', VerifyToken, achievementRoutes);
    // Alimentos y comidas: el catalogo lo busca cualquier sesion; las comidas son del propio usuario
    router.use('/foods', VerifyToken, foodRoutes);
    // Catalogo de mascotas: especies estaticas que consulta cualquier sesion (como el de alimentos)
    router.use('/pets', VerifyToken, petCatalogRoutes);
    // Catalogo de musculos: jerarquia de grupos, partes y subpartes que consulta cualquier sesion
    router.use('/muscles', VerifyToken, muscleCatalogRoutes);
    router.use('/users/me/meals', VerifyToken, mealRoutes);
    router.use('/users/me/body-weights', VerifyToken, bodyWeightRoutes);
    // Los suplementos que toma el usuario, con su hora de recordatorio (tarjeta #224)
    router.use('/users/me/supplements', VerifyToken, supplementRoutes);
    router.use('/users/me/body-measurements', VerifyToken, bodyMeasurementRoutes);
    router.use('/users/me/heart-rate', VerifyToken, heartRateRoutes);
    router.use('/users/me/readiness/signals', VerifyToken, readinessSignalRoutes);
    router.use('/users/me/readiness', VerifyToken, readinessRoutes);
    router.use('/users/me/friends', VerifyToken, friendRoutes);
    // Musica del usuario (tarjeta #276): conectar con Spotify, playlist del entreno y canciones
    router.use('/users/me/music', VerifyToken, musicRoutes);
    // Entrenamientos en grupo: grupos, invitaciones, chat y graficas del grupo
    router.use('/users/me/groups', VerifyToken, groupRoutes);
    // Fotos de progreso: privadas, solo con la sesion de su dueña
    router.use('/users/me/progress-photos', VerifyToken, progressPhotoRoutes);
    // La mascota del usuario: antes que /users, para que "me" no se confunda con un :userId
    router.use('/users/me/pet', VerifyToken, myPetRoutes);
    router.use('/users', VerifyToken, userRoutes);

    // La documentacion y el healthcheck son publicos
    router.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

    /** Healthcheck */
    /**
     * @openapi
     * /ping:
     *   get:
     *     tags: [Health]
     *     summary: Comprueba que la API está viva
     *     security: []
     *     responses:
     *       200:
     *         description: La API responde
     *         content:
     *           application/json:
     *             example: { hello: world }
     */
    router.get('/ping', (req, res) => res.status(200).json({ hello: 'world' }));

    /** Error handling */
    router.use((req, res, next) => {
        next(new Error('Not found'));
    });

    router.use(ErrorHandler);

    const server = http.createServer(router);
    // Socket.IO comparte el servidor HTTP: los avisos en tiempo real van por el mismo puerto
    initSocket(server);

    // La direccion de escucha es opcional: si HOST no esta en el .env se llama a listen sin
    // direccion, que es como estaba antes y escucha en todas las interfaces. Se pide en el
    // .env cuando hace falta dejar escrito por donde entra el proxy o la red interna.
    const onListening = () => {
        Logging.info(`Server is running on ${config.server.host ?? 'all interfaces'}, port ${config.server.port}`);
        // Sincronizacion del catalogo de ejercicios (solo si CATALOG_SYNC_HOURS esta puesta)
        startCatalogSync();
    };

    if (config.server.host) {
        server.listen(config.server.port, config.server.host, onListening);
    } else {
        server.listen(config.server.port, onListening);
    }
};
