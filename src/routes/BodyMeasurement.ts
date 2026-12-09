import express from 'express';
import controller from '../controllers/BodyMeasurement';

import { Schemas, ValidateId, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de las medidas corporales del propio usuario. Se montan en /users/me/body-measurements
// (ver server.ts) ANTES que /users. Solo para el rol USER, como el peso.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/body-measurements:
 *   post:
 *     tags: [My body measurements]
 *     summary: Apunta mis medidas
 *     description: >
 *       Pecho, cintura, cadera, brazo y muslo en cm. Todas son opcionales pero hace falta al menos una,
 *       entre 10 y 300 cm. `date` (AAAA-MM-DD) es opcional: si no se envía es hoy.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/BodyMeasurementInput' }
 *     responses:
 *       201:
 *         description: Las medidas apuntadas
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 bodyMeasurement: { $ref: '#/components/schemas/BodyMeasurement' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My body measurements]
 *     summary: Mi historial de medidas
 *     description: De la más reciente a la más vieja. Si no ha apuntado ninguna, la lista va vacía.
 *     responses:
 *       200:
 *         description: Mis medidas
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 bodyMeasurements: { type: array, items: { $ref: '#/components/schemas/BodyMeasurement' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', ValidateJoi(Schemas.bodyMeasurement.create), controller.createBodyMeasurement);
router.get('/', controller.listMyBodyMeasurements);

/**
 * @openapi
 * /users/me/body-measurements/{bodyMeasurementId}:
 *   delete:
 *     tags: [My body measurements]
 *     summary: Borra unas medidas mías
 *     description: Responde 204. Si son de otro usuario, ya estaban borradas o no existen, 404.
 *     parameters:
 *       - in: path
 *         name: bodyMeasurementId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: Las medidas se han borrado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.delete('/:bodyMeasurementId', ValidateId('bodyMeasurementId'), controller.deleteMyBodyMeasurement);

export default router;
