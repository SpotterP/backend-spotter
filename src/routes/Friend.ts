import express from 'express';
import controller from '../controllers/Friend';

import { Schemas, ValidateId, ValidateJoi, ValidateQuery } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de los amigos del propio usuario. Se montan en /users/me/friends (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/friends:
 *   post:
 *     tags: [My friends]
 *     summary: Envía una solicitud de amistad
 *     description: >
 *       Se envía el `username` de la otra persona (o su `email`, solo uno de los dos). La solicitud queda
 *       pendiente hasta que ella la acepte. Si no existe responde 404. Si es el propio usuario responde 400.
 *       Si ya hay una solicitud (en cualquier sentido) o ya son amigos responde 409.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/FriendInput' }
 *     responses:
 *       201: { description: La solicitud queda pendiente }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My friends]
 *     summary: Mis amigos y mis solicitudes
 *     description: >
 *       Devuelve `friends` (mis amigos), `requests` (solicitudes que me han enviado y están pendientes)
 *       y `sent` (las que he enviado y aún no han aceptado). De cada persona solo se ve el id, el nombre y el username.
 *       Si no hay ninguna, las listas van vacías (no es un 404).
 *     responses:
 *       200:
 *         description: Mis amigos y mis solicitudes pendientes
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 friends: { type: array, items: { type: object, properties: { _id: { type: string }, name: { type: string }, username: { type: string } } } }
 *                 requests: { type: array, items: { type: object, properties: { _id: { type: string }, user: { type: object, properties: { _id: { type: string }, name: { type: string }, username: { type: string } } } } } }
 *                 sent: { type: array, items: { type: object, properties: { _id: { type: string }, user: { type: object, properties: { _id: { type: string }, name: { type: string }, username: { type: string } } } } } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', ValidateJoi(Schemas.friend.create), controller.sendRequest);
router.get('/', controller.listFriends);

/**
 * @openapi
 * /users/me/friends/{requestId}/accept:
 *   post:
 *     tags: [My friends]
 *     summary: Acepta una solicitud de amistad
 *     description: >
 *       Solo puede aceptarla quien la recibió. Responde 200 y las dos personas pasan a ser amigas.
 *       Si la solicitud no existe, es de otra persona o ya no está pendiente, responde 404.
 *     parameters:
 *       - in: path
 *         name: requestId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200: { description: Ya son amigas }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.post('/:requestId/accept', ValidateId('requestId'), controller.acceptRequest);

/**
 * @openapi
 * /users/me/friends/requests/{requestId}:
 *   delete:
 *     tags: [My friends]
 *     summary: Cancela o rechaza una solicitud de amistad
 *     description: >
 *       Sirve para las dos cosas: la persona que envió la solicitud la cancela y la que la recibió la rechaza.
 *       Responde 204 y la solicitud desaparece de las dos listas (después se puede volver a enviar).
 *       Si la solicitud no existe, es de otras personas o ya fue aceptada, responde 404 y la amistad sigue.
 *     parameters:
 *       - in: path
 *         name: requestId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: La solicitud ya no existe }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.delete('/requests/:requestId', ValidateId('requestId'), controller.deleteRequest);

/**
 * @openapi
 * /users/me/friends/{friendId}/compare:
 *   get:
 *     tags: [My friends]
 *     summary: Compara mis músculos con los de una amiga
 *     description: >
 *       Devuelve, por cada músculo (la categoría del ejercicio), el volumen (repeticiones x peso) del usuario
 *       de la sesión (`me`) y el de su amiga (`friend`) en los últimos `days` días. Salen siempre todos los
 *       músculos, con 0 si alguien no lo ha entrenado. Solo se ven totales: nunca los entrenamientos ni el
 *       peso corporal de la amiga. `friendId` es el id del usuario amigo (el `_id` que sale en `friends`).
 *       Si no son amigas (o no existe ese usuario) responde 404 sin decir cuál de los dos casos es.
 *     parameters:
 *       - in: path
 *         name: friendId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: query
 *         name: days
 *         description: Los últimos días a comparar, de 1 a 365 (por defecto 30)
 *         schema: { type: integer, minimum: 1, maximum: 365, default: 30 }
 *     responses:
 *       200:
 *         description: El volumen de cada músculo, el mío y el de mi amiga
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 comparison:
 *                   type: object
 *                   properties:
 *                     friend:
 *                       type: object
 *                       properties:
 *                         _id: { type: string, example: 6ab3f2fe9c500204a7d5f8a2 }
 *                         name: { type: string, example: Ana }
 *                     days: { type: integer, example: 30 }
 *                     muscles:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           category: { type: string, example: CHEST }
 *                           me: { type: number, example: 1800 }
 *                           friend: { type: number, example: 2400 }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/:friendId/compare', ValidateId('friendId'), ValidateQuery(Schemas.query.compare), controller.compareWithFriend);

/**
 * @openapi
 * /users/me/friends/{friendId}/sessions:
 *   get:
 *     tags: [My friends]
 *     summary: Los entrenamientos de una amiga
 *     description: >
 *       Del más reciente al más antiguo, con paginación. De cada uno salen la fecha, el nombre de la rutina
 *       (`workoutName`, `null` si no la hubo), los ejercicios con sus series y solo las fotos `FRIENDS`.
 *       Nunca salen la nota, la valoración, las agujetas ni el email. Es de solo lectura.
 *       Si no son amigas (o la solicitud está pendiente) responde 404.
 *     parameters:
 *       - in: path
 *         name: friendId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 10 }
 *     responses:
 *       200: { description: '`friend`, `sessions` y `pagination`' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/:friendId/sessions', ValidateId('friendId'), ValidateQuery(Schemas.query.session), controller.listFriendSessions);

/**
 * @openapi
 * /users/me/friends/{friendId}/sessions/{sessionId}:
 *   get:
 *     tags: [My friends]
 *     summary: Un entrenamiento de una amiga
 *     description: Lo mismo que en la lista. Si no son amigas o el entrenamiento no es suyo, 404.
 *     parameters:
 *       - in: path
 *         name: friendId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200: { description: '`friend` y `session`' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/:friendId/sessions/:sessionId', ValidateId('friendId'), ValidateId('sessionId'), controller.getFriendSession);

/**
 * @openapi
 * /users/me/friends/{friendId}/sessions/{sessionId}/photos/{photoId}:
 *   get:
 *     tags: [My friends]
 *     summary: La imagen de una foto que mi amiga ha compartido
 *     description: Solo las fotos `FRIENDS`. Una foto `ONLY_ME` responde 404, como si no existiera.
 *     parameters:
 *       - in: path
 *         name: friendId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: path
 *         name: photoId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200:
 *         description: La imagen
 *         content:
 *           image/jpeg: { schema: { type: string, format: binary } }
 *           image/png: { schema: { type: string, format: binary } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/:friendId/sessions/:sessionId/photos/:photoId', ValidateId('friendId'), ValidateId('sessionId'), ValidateId('photoId'), controller.readFriendPhoto);

/**
 * @openapi
 * /users/me/friends/{friendId}/workouts:
 *   get:
 *     tags: [My friends]
 *     summary: Las rutinas de una amiga
 *     description: >
 *       Sus rutinas activas, ordenadas por nombre, con los ejercicios completos (series, repeticiones y
 *       superseries). Los ejercicios borrados no salen. Es de solo lectura. Si no son amigas (o la solicitud
 *       está pendiente) responde 404.
 *     parameters:
 *       - in: path
 *         name: friendId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200:
 *         description: '`friend` y `workouts`'
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 friend: { type: object, properties: { _id: { type: string }, name: { type: string } } }
 *                 workouts: { type: array, items: { $ref: '#/components/schemas/WorkoutPopulated' } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/:friendId/workouts', ValidateId('friendId'), controller.listFriendWorkouts);

/**
 * @openapi
 * /users/me/friends/{friendId}/workouts/{workoutId}/copy:
 *   post:
 *     tags: [My friends]
 *     summary: Copia una rutina de una amiga a mis rutinas
 *     description: >
 *       Crea una rutina nueva que es del usuario de la sesión, con el nombre, la descripción y los ejercicios de la
 *       original, y sin días. Si ya tiene una con ese nombre, la copia se llama «nombre (2)», «nombre (3)»...
 *       Los ejercicios propios de la amiga se guardan también como ejercicios míos (si ya tengo uno con ese
 *       nombre, se usa el mío). La copia es independiente: cambiar o borrar la original no la modifica.
 *       Si no son amigas, o la rutina no es suya o no existe, responde 404.
 *     parameters:
 *       - in: path
 *         name: friendId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *       - in: path
 *         name: workoutId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       201: { $ref: '#/components/responses/WorkoutOne' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 */
router.post('/:friendId/workouts/:workoutId/copy', ValidateId('friendId'), ValidateId('workoutId'), controller.copyFriendWorkout);

/**
 * @openapi
 * /users/me/friends/{friendId}:
 *   delete:
 *     tags: [My friends]
 *     summary: Quita a una amiga
 *     description: >
 *       `friendId` es el id del usuario amigo (el `_id` que sale en `friends`). Responde 204 y deja de
 *       ser amiga de las dos partes. Si no eran amigas responde 404.
 *     parameters:
 *       - in: path
 *         name: friendId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: Ya no son amigas }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.delete('/:friendId', ValidateId('friendId'), controller.removeFriend);

export default router;
