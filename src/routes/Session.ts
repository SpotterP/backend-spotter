import express from 'express';
import controller from '../controllers/Session';

import { Schemas, ValidateId, ValidateJoi, ValidateQuery } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';
import photos from '../controllers/SessionPhoto';
import uploadSessionPhoto from '../middleware/UploadSessionPhoto';

// Rutas de los entrenamientos realizados del propio usuario. Se montan en /users/me/sessions
// (ver server.ts), antes que /users para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario ve unicamente los suyos.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/sessions:
 *   post:
 *     tags: [My sessions]
 *     summary: Guarda un entrenamiento terminado
 *     description: >
 *       La app lo envía entero al pulsar finalizar. El usuario es el de la sesión. `workout` es
 *       opcional: se omite si el entrenamiento se empezó de cero; si se envía, tiene que ser una rutina mía. Si la rutina o algún ejercicio no existe, responde 404. Cada ejercicio lleva las series
 *       que se han hecho, con sus repeticiones y su peso en kg. Cada serie puede llevar un RPE opcional de 1 a 10
 *       y una nota breve de texto. Cada ejercicio puede llevar además `height`, la altura a la que se dejó la máquina
 *       (un número de 0 a 500; si no se envía, no se guarda). El entrenamiento también admite una nota general y una valoración de 1 a 5.
 *       La respuesta trae también `newAchievements`: los logros de peso (25, 50, 75, 100, 125, 150 y 200 kg en un ejercicio)
 *       que este entrenamiento consigue por primera vez; si salta varios hitos de golpe, salen todos, y si no hay ninguno, la lista viene vacía.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/SessionInput' }
 *     responses:
 *       201:
 *         description: El entrenamiento guardado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [session]
 *               properties:
 *                 session: { $ref: '#/components/schemas/SessionCreated' }
 *                 newAchievements:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       exercise:
 *                         type: object
 *                         properties:
 *                           _id: { type: string }
 *                           name: { type: string, example: Press banca }
 *                       weight: { type: number, example: 50 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.post('/', ValidateJoi(Schemas.session.create), controller.createSession);

/**
 * @openapi
 * /users/me/sessions:
 *   get:
 *     tags: [My sessions]
 *     summary: Lista mis entrenamientos
 *     description: Del más reciente al más antiguo, con paginación. Solo los del usuario de la sesión.
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 10 }
 *     responses:
 *       200:
 *         description: Una página de mis entrenamientos
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [sessions, pagination]
 *               properties:
 *                 sessions:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/Session' }
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *                     hasNextPage: { type: boolean }
 *                     hasPrevPage: { type: boolean }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/', ValidateQuery(Schemas.query.session), controller.listSessions);

/**
 * @openapi
 * /users/me/sessions/days:
 *   get:
 *     tags: [My sessions]
 *     summary: Los días de un mes en los que he entrenado
 *     description: >
 *       Devuelve las fechas (AAAA-MM-DD, en UTC) del mes pedido con al menos un entrenamiento mío, sin repetir
 *       y de menor a mayor. Es para marcar los días entrenados en el calendario. Si el mes no tiene ninguno, la lista viene vacía.
 *     parameters:
 *       - in: query
 *         name: month
 *         required: true
 *         schema: { type: string, pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$', example: '2026-12' }
 *     responses:
 *       200:
 *         description: Los días entrenados del mes
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 days:
 *                   type: array
 *                   items: { type: string, example: '2026-12-01' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/days', ValidateQuery(Schemas.query.sessionDays), controller.listDays);

/**
 * @openapi
 * /users/me/sessions/{sessionId}:
 *   get:
 *     tags: [My sessions]
 *     summary: Devuelve un entrenamiento mío
 *     description: Con sus ejercicios completos y sus series. Si es de otro usuario o no existe, responde 404.
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200:
 *         description: El entrenamiento
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 session: { $ref: '#/components/schemas/Session' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/:sessionId', ValidateId('sessionId'), controller.readSession);

/**
 * @openapi
 * /users/me/sessions/{sessionId}/music:
 *   post:
 *     tags: [My sessions]
 *     summary: Guarda las canciones de un entrenamiento
 *     description: >
 *       Coge de la cuenta de música conectada las canciones que sonaron en Spotify entre `startedAt` y
 *       `finishedAt` del entrenamiento (con 5 minutos de margen y un máximo de 50), las guarda en el
 *       entrenamiento y lo devuelve con `tracks`. Repetir la llamada sustituye las canciones. Responde
 *       404 si el entrenamiento no es del usuario o no existe, 409 si no hay cuenta conectada y 503 si
 *       Spotify no está configurado o no responde.
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200:
 *         description: El entrenamiento con sus canciones
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 session: { $ref: '#/components/schemas/Session' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: No hay ninguna cuenta de música conectada
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'No hay ninguna cuenta de música conectada' }
 *       503:
 *         description: Spotify no está configurado o no responde
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'Spotify no responde: inténtalo más tarde' }
 */
router.post('/:sessionId/music', ValidateId('sessionId'), controller.attachSessionTracks);

/**
 * @openapi
 * /users/me/sessions/{sessionId}/photos:
 *   post:
 *     tags: [My sessions]
 *     summary: Añade una foto a un entrenamiento mío
 *     description: >
 *       JPG o PNG de hasta 10 MB en el campo `file`, y `visibility` (ONLY_ME por defecto, o FRIENDS).
 *       Un entrenamiento admite 5 fotos: la sexta responde 409.
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file]
 *             properties:
 *               file: { type: string, format: binary }
 *               visibility: { type: string, enum: [ONLY_ME, FRIENDS] }
 *     responses:
 *       201:
 *         description: La foto guardada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 photo: { $ref: '#/components/schemas/SessionPhoto' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 * /users/me/sessions/{sessionId}/photos/{photoId}:
 *   parameters:
 *     - in: path
 *       name: sessionId
 *       required: true
 *       schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     - in: path
 *       name: photoId
 *       required: true
 *       schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *   get:
 *     tags: [My sessions]
 *     summary: Descarga una foto mía
 *     description: La imagen. No hay dirección pública, hace falta la sesión de su dueño.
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
 *   patch:
 *     tags: [My sessions]
 *     summary: Cambia quién ve una foto
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/SessionPhotoUpdate' }
 *     responses:
 *       200:
 *         description: La foto cambiada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 photo: { $ref: '#/components/schemas/SessionPhoto' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   delete:
 *     tags: [My sessions]
 *     summary: Borra una foto mía
 *     responses:
 *       204: { description: La foto y su archivo se han borrado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
const photoIds = [ValidateId('sessionId'), ValidateId('photoId')];

router.post('/:sessionId/photos', ValidateId('sessionId'), uploadSessionPhoto, ValidateJoi(Schemas.sessionPhoto.upload), photos.addPhoto);
router.get('/:sessionId/photos/:photoId', ...photoIds, photos.readPhoto);
router.patch('/:sessionId/photos/:photoId', ...photoIds, ValidateJoi(Schemas.sessionPhoto.update), photos.setVisibility);
router.delete('/:sessionId/photos/:photoId', ...photoIds, photos.removePhoto);

/**
 * @openapi
 * /users/me/sessions/{sessionId}/share:
 *   post:
 *     tags: [My sessions]
 *     summary: Comparte un entrenamiento mío con un enlace
 *     description: >
 *       Crea un enlace público de solo lectura (`/shared/sessions/{token}`) con un código largo y aleatorio.
 *       Compartir dos veces el mismo entrenamiento devuelve el mismo enlace. El enlace dura hasta que se quita con DELETE.
 *       Si el entrenamiento es de otro usuario o no existe, responde 404.
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       201:
 *         description: El enlace
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token: { type: string, example: 'Zx3k0tQeJ1pD8mYb7r2oVn5sUa4HgWcLfEiTjK9PqXM' }
 *                 url: { type: string, example: '/shared/sessions/Zx3k0tQeJ1pD8mYb7r2oVn5sUa4HgWcLfEiTjK9PqXM' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   delete:
 *     tags: [My sessions]
 *     summary: Deja de compartir un entrenamiento mío
 *     description: El enlace deja de funcionar. Si el entrenamiento no estaba compartido también responde 204. Si es de otro usuario o no existe, 404.
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204:
 *         description: Ya no se comparte
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.post('/:sessionId/share', ValidateId('sessionId'), controller.shareSession);
router.delete('/:sessionId/share', ValidateId('sessionId'), controller.unshareSession);

export = router;
