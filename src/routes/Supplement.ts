import express from 'express';
import controller from '../controllers/Supplement';

import { Schemas, ValidateId, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de los suplementos del propio usuario. Se montan en /users/me/supplements (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario apunta y ve unicamente los suyos.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/supplements:
 *   post:
 *     tags: [My supplements]
 *     summary: Apunta un suplemento
 *     description: >
 *       Se envía el nombre (obligatorio) y, si quiere, la dosis, la hora del recordatorio
 *       (`reminderTime`, HH:MM en 24 h) y una nota. El dueño es siempre el usuario de la sesión.
 *       Una hora que no existe (`25:00` o `7:30`) responde 422.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/SupplementInput' }
 *     responses:
 *       201: { $ref: '#/components/responses/SupplementOne' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My supplements]
 *     summary: Mis suplementos
 *     description: >
 *       Los suplementos del usuario de la sesión, por orden alfabético, cada uno con su dosis y su hora de
 *       recordatorio. Si no ha apuntado ninguno, la lista va vacía (no es un 404).
 *     responses:
 *       200:
 *         description: Mis suplementos, por orden alfabético
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 supplements: { type: array, items: { $ref: '#/components/schemas/Supplement' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', ValidateJoi(Schemas.supplement.create), controller.createSupplement);
router.get('/', controller.listMySupplements);

/**
 * @openapi
 * /users/me/supplements/{supplementId}:
 *   put:
 *     tags: [My supplements]
 *     summary: Modifica un suplemento mío
 *     description: >
 *       Hay que enviar el suplemento entero: el `name` es obligatorio y lo que no se envía se queda vacío.
 *       Si el suplemento es de otro usuario, está borrado o no existe, responde 404.
 *     parameters:
 *       - in: path
 *         name: supplementId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/SupplementInput' }
 *     responses:
 *       200: { $ref: '#/components/responses/SupplementOne' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   delete:
 *     tags: [My supplements]
 *     summary: Borra un suplemento mío
 *     description: >
 *       Se usa cuando el usuario deja de tomar el suplemento o lo apuntó mal. Responde 204. Si el suplemento
 *       es de otro usuario, ya estaba borrado o no existe, responde 404: no se confirma que exista.
 *     parameters:
 *       - in: path
 *         name: supplementId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: El suplemento se ha borrado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.put('/:supplementId', ValidateId('supplementId'), ValidateJoi(Schemas.supplement.create), controller.updateMySupplement);
router.delete('/:supplementId', ValidateId('supplementId'), controller.deleteMySupplement);

export default router;
