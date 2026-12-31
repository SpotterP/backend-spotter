import express from 'express';
import controller from '../controllers/Group';

import { Schemas, ValidateId, ValidateJoi, ValidateQuery } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de los entrenamientos en grupo. Se montan en /users/me/groups (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/groups:
 *   post:
 *     tags: [My groups]
 *     summary: Crea un entrenamiento en grupo
 *     description: Quien lo crea es el propietario y ya entra como miembro. `date` es opcional.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string, example: Pierna del sábado }
 *               date: { type: string, format: date-time }
 *               workout: { type: string, description: 'Id de una rutina del propietario (opcional)', example: 6ab2d1ad9ada2730451295a7 }
 *     responses:
 *       201: { description: El grupo creado }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My groups]
 *     summary: Mis grupos y mis invitaciones
 *     description: Devuelve `groups` (en los que soy miembro) e `invitations` (los que me han invitado y aún no he aceptado).
 *     responses:
 *       200: { description: '`groups` e `invitations`' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', ValidateJoi(Schemas.group.create), controller.createGroup);
router.get('/', controller.listGroups);

/**
 * @openapi
 * /users/me/groups/{groupId}:
 *   get:
 *     tags: [My groups]
 *     summary: Un grupo con sus miembros
 *     description: Solo lo ven sus miembros. Si no existe o no soy miembro responde 404.
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200: { description: El grupo }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   delete:
 *     tags: [My groups]
 *     summary: Borra el grupo
 *     description: Solo el propietario. También se borran los mensajes del chat. Si no es suyo responde 404.
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: El grupo ya no existe }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/:groupId', ValidateId('groupId'), controller.getGroup);
router.delete('/:groupId', ValidateId('groupId'), controller.deleteGroup);

/**
 * @openapi
 * /users/me/groups/{groupId}/invitations:
 *   post:
 *     tags: [My groups]
 *     summary: Invita a alguien al grupo
 *     description: >
 *       Solo el propietario. Se envía el `username` de la otra persona. Si no existe o el grupo no es mío, 404.
 *       Si me invito a mí mismo, 422. Si ya está dentro o ya está invitada, 409.
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [username]
 *             properties:
 *               username: { type: string, example: ana }
 *     responses:
 *       201: { description: La invitación queda pendiente }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   delete:
 *     tags: [My groups]
 *     summary: Rechaza una invitación
 *     description: Quien está invitado la rechaza. Si no estaba invitado responde 404.
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: Ya no está invitado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.post('/:groupId/invitations', ValidateId('groupId'), ValidateJoi(Schemas.group.invite), controller.inviteUser);
router.delete('/:groupId/invitations', ValidateId('groupId'), controller.rejectInvitation);

/**
 * @openapi
 * /users/me/groups/{groupId}/accept:
 *   post:
 *     tags: [My groups]
 *     summary: Acepta una invitación
 *     description: Quien está invitado pasa a ser miembro. Si no estaba invitado responde 404.
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200: { description: Ya es miembro }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.post('/:groupId/accept', ValidateId('groupId'), controller.acceptInvitation);

/**
 * @openapi
 * /users/me/groups/{groupId}/members/{memberId}:
 *   delete:
 *     tags: [My groups]
 *     summary: Echa a un miembro del grupo
 *     description: Solo el propietario. No se puede echar a sí mismo (422). Si no es su grupo o no es miembro, 404.
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: path
 *         name: memberId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: Ya no es miembro }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.delete('/:groupId/members/:memberId', ValidateId('groupId'), ValidateId('memberId'), controller.removeMember);

/**
 * @openapi
 * /users/me/groups/{groupId}/messages:
 *   get:
 *     tags: [My groups]
 *     summary: Los últimos mensajes del chat
 *     description: Los últimos 50, del más antiguo al más nuevo. Solo para miembros (si no, 404).
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200: { description: '`messages`' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   post:
 *     tags: [My groups]
 *     summary: Escribe un mensaje en el chat
 *     description: Se guarda y se avisa por Socket.IO (evento `group:message`) a todos los miembros.
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [text]
 *             properties:
 *               text: { type: string, example: ¿Quedamos a las 7? }
 *     responses:
 *       201: { description: El mensaje guardado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/:groupId/messages', ValidateId('groupId'), controller.listMessages);
router.post('/:groupId/messages', ValidateId('groupId'), ValidateJoi(Schemas.group.message), controller.sendMessage);

/**
 * @openapi
 * /users/me/groups/{groupId}/stats:
 *   get:
 *     tags: [My groups]
 *     summary: Gráficas del grupo
 *     description: >
 *       El volumen (repeticiones x peso) de los últimos `days` días sumando a todos los miembros:
 *       `muscles` (total de cada músculo) y `members` (total de cada miembro). Solo para miembros (si no, 404).
 *     parameters:
 *       - in: path
 *         name: groupId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: query
 *         name: days
 *         description: Los últimos días, de 1 a 365 (por defecto 30)
 *         schema: { type: integer, minimum: 1, maximum: 365, default: 30 }
 *     responses:
 *       200: { description: '`stats` con `days`, `muscles` y `members`' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/:groupId/stats', ValidateId('groupId'), ValidateQuery(Schemas.query.compare), controller.getGroupStats);

export default router;
