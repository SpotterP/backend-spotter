import express from 'express';
import controller from '../controllers/HeartRate';

import { Schemas, ValidateId, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de las pulsaciones del propio usuario. Se montan en /users/me/heart-rate (ver server.ts)
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/heart-rate:
 *   post:
 *     tags: [My heart rate]
 *     summary: Guarda mis pulsaciones
 *     description: >
 *       `bpm` entero de 30 a 220. `date` (AAAA-MM-DD) es opcional: si no se envía es hoy.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/HeartRateInput' }
 *     responses:
 *       201:
 *         description: La medición guardada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 heartRate: { $ref: '#/components/schemas/HeartRate' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My heart rate]
 *     summary: Mi historial de pulsaciones
 *     description: De la más reciente a la más antigua. Sin mediciones, la lista va vacía.
 *     responses:
 *       200:
 *         description: Mis mediciones
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 heartRates: { type: array, items: { $ref: '#/components/schemas/HeartRate' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', ValidateJoi(Schemas.heartRate.create), controller.createHeartRate);
router.get('/', controller.listMyHeartRates);

/**
 * @openapi
 * /users/me/heart-rate/{heartRateId}:
 *   delete:
 *     tags: [My heart rate]
 *     summary: Borra una medición mía
 *     description: Responde 204. Si es de otro usuario, ya estaba borrada o no existe, 404.
 *     parameters:
 *       - in: path
 *         name: heartRateId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: La medición se ha borrado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.delete('/:heartRateId', ValidateId('heartRateId'), controller.deleteMyHeartRate);

export default router;
