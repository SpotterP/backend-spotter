import express from 'express';
import controller from '../controllers/BodyWeight';

import { Schemas, ValidateId, ValidateJoi } from '../middleware/Joi';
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
 *   get:
 *     tags: [My body weight]
 *     summary: Mi historial de peso
 *     description: >
 *       Los pesos del usuario de la sesión, del más reciente al más viejo, listos para la gráfica.
 *       Si no ha apuntado ninguno, la lista va vacía (no es un 404).
 *     responses:
 *       200:
 *         description: Mis pesos, del más reciente al más viejo
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 bodyWeights: { type: array, items: { $ref: '#/components/schemas/BodyWeight' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', ValidateJoi(Schemas.bodyWeight.create), controller.createBodyWeight);
router.get('/', controller.listMyBodyWeights);

/**
 * @openapi
 * /users/me/body-weights/{bodyWeightId}:
 *   delete:
 *     tags: [My body weight]
 *     summary: Borra un peso mío
 *     description: >
 *       Se usa cuando el usuario apuntó un peso equivocado. Responde 204. Si el peso es de otro usuario,
 *       ya estaba borrado o no existe, responde 404: no se confirma que exista.
 *     parameters:
 *       - in: path
 *         name: bodyWeightId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: El peso se ha borrado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.delete('/:bodyWeightId', ValidateId('bodyWeightId'), controller.deleteMyBodyWeight);

export default router;
