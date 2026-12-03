import express from 'express';
import controller from '../controllers/BodyWeight';

import { Schemas, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas del peso corporal del propio usuario. Se montan en /users/me/body-weights (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario apunta y ve unicamente sus pesos.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/body-weights:
 *   post:
 *     tags: [My body weight]
 *     summary: Apunta mi peso
 *     description: >
 *       Se envía el peso en kg. `date` (AAAA-MM-DD) es opcional: si no se envía es hoy. Un peso de 0,
 *       negativo o mayor de 500 responde 422 y no se guarda. El dueño es siempre el usuario de la sesión.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/BodyWeightInput' }
 *     responses:
 *       201: { $ref: '#/components/responses/BodyWeightOne' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.post('/', ValidateJoi(Schemas.bodyWeight.create), controller.createBodyWeight);

export default router;
