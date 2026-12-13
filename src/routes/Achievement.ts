import express from 'express';
import controller from '../controllers/Achievement';

import { RequireRole } from '../middleware/RequireRole';

// Ruta de los logros del propio usuario. Se monta en /users/me/achievements (ver server.ts),
// antes que /users para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario ve unicamente los suyos.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/achievements:
 *   get:
 *     tags: [My achievements]
 *     summary: Mis logros por pesos clave en cada ejercicio
 *     description: >
 *       Los hitos son 25, 50, 75, 100, 125, 150 y 200 kg, contados con el mayor peso de una serie.
 *       Por cada ejercicio que he hecho salen mi mejor peso, los hitos que he conseguido (con la fecha del
 *       primer entrenamiento que lo alcanzó) y el siguiente hito pendiente (`next`, null si ya los tengo todos).
 *       Se calculan con mis entrenamientos; si no he entrenado nunca, la lista viene vacía.
 *     responses:
 *       200:
 *         description: Mis logros
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 achievements:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       exercise:
 *                         type: object
 *                         properties:
 *                           _id: { type: string }
 *                           name: { type: string, example: Press banca }
 *                       bestWeight: { type: number, example: 100 }
 *                       unlocked:
 *                         type: array
 *                         items:
 *                           type: object
 *                           properties:
 *                             weight: { type: number, example: 50 }
 *                             date: { type: string, format: date-time }
 *                       next: { type: number, nullable: true, example: 125 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/', controller.listAchievements);

export = router;
