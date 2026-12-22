import express from 'express';
import controller from '../controllers/Progress';

import { Schemas, ValidateId, ValidateQuery } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Ruta del progreso del propio usuario. Se monta en /users/me/progress (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario ve únicamente su progreso.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/progress/muscle-ranks:
 *   get:
 *     tags: [My progress]
 *     summary: Calcula mis rangos de fuerza relativa por grupo muscular
 *     description: >
 *       Divide el mejor 1RM estimado por ejercicio entre el peso corporal más reciente. Los resultados por grupo
 *       muscular se ponderan por las series efectivas de cada ejercicio. Niveles locales: Principiante (0),
 *       Bronce (0,5), Plata (0,75), Oro (1), Platino (1,5) y Diamante (2). No son percentiles de población.
 *     responses:
 *       200: { description: Rangos y motivos por los que no se pudo calcular alguno }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/muscle-ranks', controller.readMuscleRanks);

/**
 * @openapi
 * /users/me/progress:
 *   get:
 *     tags: [My progress]
 *     summary: Muestra mi progreso
 *     description: >
 *       Resumen de los entrenamientos del usuario de la sesión (los de otros usuarios no cuentan).
 *       `trainedDays` son las fechas en las que entrenó (AAAA-MM-DD, en UTC), sin repetir y de la
 *       más antigua a la más reciente. `exercises` lleva cada ejercicio hecho con las veces que
 *       aparece en sus entrenamientos (`timesDone`), de más a menos veces.
 *     responses:
 *       200:
 *         description: El progreso del usuario
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [progress]
 *               properties:
 *                 progress:
 *                   type: object
 *                   required: [totalSessions, trainedDays, exercises]
 *                   properties:
 *                     totalSessions: { type: integer, example: 3 }
 *                     trainedDays:
 *                       type: array
 *                       items: { type: string, format: date, example: '2026-11-17' }
 *                     exercises:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           exercise:
 *                             type: object
 *                             properties:
 *                               _id: { type: string, example: 6ab2d1ad9ada2730451295a7 }
 *                               name: { type: string, example: Press banca }
 *                           timesDone: { type: integer, example: 2 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/', controller.readProgress);

/**
 * @openapi
 * /users/me/progress/exercises/{exerciseId}:
 *   get:
 *     tags: [My progress]
 *     summary: Muestra mis estadísticas de un ejercicio
 *     description: >
 *       Récords y evolución del usuario de la sesión en un ejercicio del catálogo, calculados con sus entrenamientos
 *       (los de otros usuarios no cuentan). `maxWeight` es el peso más alto que ha levantado y `bestSet` la serie con
 *       más peso (con el mismo peso, la de más repeticiones; si siguen empatadas, la más antigua). `totalVolume` es la
 *       suma de repeticiones x peso de todas sus series. `points` tiene un punto por entrenamiento, del más antiguo al más
 *       reciente, con la fecha de inicio del entrenamiento. Un entrenamiento donde el ejercicio salió sin ninguna serie no
 *       cuenta. `estimatedOneRepMax` (del ejercicio y de cada punto) es el 1RM estimado con la fórmula de Epley,
 *       peso x (1 + repeticiones / 30), con un decimal: se toma la serie que da más, con 1 repetición es el propio peso
 *       y las series de más de 12 repeticiones y las de calentamiento no cuentan (0 si no hay ninguna que valga). Si el usuario nunca ha hecho el ejercicio, responde 200 con todo a 0, `bestSet` null y `points` vacío.
 *       Si el ejercicio no existe en el catálogo (o está borrado), 404.
 *     parameters:
 *       - in: path
 *         name: exerciseId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200:
 *         description: Las estadísticas del ejercicio
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 stats:
 *                   type: object
 *                   properties:
 *                     exercise:
 *                       type: object
 *                       properties:
 *                         _id: { type: string, example: 6ab2d1ad9ada2730451295a7 }
 *                         name: { type: string, example: Press banca }
 *                         category: { type: string, example: CHEST }
 *                     maxWeight: { type: number, example: 80 }
 *                     bestSet:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         reps: { type: integer, example: 5 }
 *                         weight: { type: number, example: 80 }
 *                         date: { type: string, format: date-time }
 *                     estimatedOneRepMax: { type: number, example: 93.3 }
 *                     totalVolume: { type: number, example: 5400 }
 *                     totalSets: { type: integer, example: 12 }
 *                     sessions: { type: integer, example: 3 }
 *                     points:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           date: { type: string, format: date-time }
 *                           sets: { type: integer, example: 4 }
 *                           maxWeight: { type: number, example: 75 }
 *                           volume: { type: number, example: 1800 }
 *                           estimatedOneRepMax: { type: number, example: 87.5 }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/exercises/:exerciseId', ValidateId('exerciseId'), controller.readExerciseStats);

/**
 * @openapi
 * /users/me/progress/muscles:
 *   get:
 *     tags: [My progress]
 *     summary: Muestra los músculos que he entrenado en un periodo
 *     description: >
 *       Agrupa por grupo muscular (la categoría del ejercicio) lo que el usuario de la sesión entrenó entre `from`
 *       (incluido) y `to` (excluido). Los entrenamientos de otros usuarios no cuentan. El cliente manda el periodo en
 *       su hora local (semana de lunes a domingo o mes natural). Cada grupo lleva sus series, su volumen (repeticiones
 *       x peso), la fecha de la última vez y los ejercicios hechos. Los grupos van de más a menos series. Un periodo sin
 *       entrenamientos responde 200 con `groups` vacío.
 *     parameters:
 *       - in: query
 *         name: from
 *         required: true
 *         schema: { type: string, format: date-time }
 *       - in: query
 *         name: to
 *         required: true
 *         description: Tiene que ser posterior a `from`
 *         schema: { type: string, format: date-time }
 *     responses:
 *       200:
 *         description: Los grupos musculares del periodo
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 muscles:
 *                   type: object
 *                   properties:
 *                     from: { type: string, format: date-time }
 *                     to: { type: string, format: date-time }
 *                     totalSessions: { type: integer, example: 2 }
 *                     groups:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           category: { type: string, example: LEGS }
 *                           sets: { type: integer, example: 4 }
 *                           volume: { type: number, example: 1800 }
 *                           lastDate: { type: string, format: date-time }
 *                           exercises:
 *                             type: array
 *                             items:
 *                               type: object
 *                               properties:
 *                                 _id: { type: string, example: 6ab2d1ad9ada2730451295a7 }
 *                                 name: { type: string, example: Sentadilla búlgara }
 *                                 sets: { type: integer, example: 4 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/muscles', ValidateQuery(Schemas.query.muscles), controller.readMuscles);

/**
 * @openapi
 * /users/me/progress/summary:
 *   get:
 *     tags: [My progress]
 *     summary: Muestra mi racha, mis récords y mis datos por semana
 *     description: >
 *       Resumen del usuario de la sesión con sus entrenamientos (los de otros usuarios no cuentan). `streak` son los
 *       días seguidos con al menos un entrenamiento hasta hoy (en UTC); si hoy todavía no ha entrenado pero entrenó
 *       ayer, la racha sigue viva. `records` tiene el mejor peso de cada ejercicio con la fecha en que lo levantó
 *       (con el mismo peso, la más antigua), del peso más alto al más bajo. `weeks` resume cada semana (de lunes a
 *       domingo en UTC) con el volumen (repeticiones x peso), minutos de entrenamiento y repeticiones de series
 *       efectivas. Incluye semanas vacías entre el primer entrenamiento y la semana actual con valores cero;
 *       `weekStart` es el lunes. `weeklyStreak` son las semanas seguidas (de lunes a domingo, en UTC) en las que ha
 *       hecho al menos `weeklyGoal` entrenamientos; la semana en curso cuenta si ya ha cumplido, pero no rompe la
 *       racha mientras no acabe. `weekSessions` son los entrenamientos de la semana en curso. `weeklyGoal` es el
 *       objetivo semanal del usuario (3 si no lo ha cambiado). `streak` se mantiene para las apps antiguas.
 *       Sin entrenamientos responde 200 con `streak` y `weeklyStreak` a 0 y las listas vacías.
 *     responses:
 *       200:
 *         description: El resumen del usuario
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [summary]
 *               properties:
 *                 summary:
 *                   type: object
 *                   required: [streak, weeklyStreak, weekSessions, weeklyGoal, records, weeks]
 *                   properties:
 *                     streak: { type: integer, example: 3 }
 *                     weeklyStreak: { type: integer, example: 2 }
 *                     weekSessions: { type: integer, example: 1 }
 *                     weeklyGoal: { type: integer, example: 3 }
 *                     records:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           exercise:
 *                             type: object
 *                             properties:
 *                               _id: { type: string, example: 6ab2d1ad9ada2730451295a7 }
 *                               name: { type: string, example: Sentadilla }
 *                           weight: { type: number, example: 85 }
 *                           date: { type: string, format: date-time }
 *                     weeks:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           weekStart: { type: string, format: date, example: '2026-11-30' }
 *                           volume: { type: number, example: 2400 }
 *                           durationMinutes: { type: number, example: 150 }
 *                           repetitions: { type: integer, example: 100 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/summary', controller.readSummary);

export = router;
