import express from 'express';
import controller from '../controllers/ProgressPhoto';

import { ValidateId } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';
import uploadSessionPhoto from '../middleware/UploadSessionPhoto';

// Rutas de las fotos de progreso del propio usuario. Se montan en /users/me/progress-photos (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario sube y ve unicamente las suyas.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/progress-photos:
 *   post:
 *     tags: [My progress photos]
 *     summary: Sube una foto de mi progreso
 *     description: >
 *       JPG o PNG de hasta 10 MB en el campo `file`, como la foto de perfil. Se le quitan la ubicación y el resto de
 *       datos escondidos y se guarda con la fecha de hoy. No tiene dirección pública: solo se ve con la sesión de su dueña.
 *       Otro tipo de archivo, una foto de más de 10 MB o la falta de archivo responden 422 y no se guarda nada.
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file]
 *             properties:
 *               file: { type: string, format: binary }
 *     responses:
 *       201:
 *         description: La foto guardada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 photo: { $ref: '#/components/schemas/ProgressPhoto' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My progress photos]
 *     summary: Mis fotos de progreso
 *     description: Las fotos del usuario de la sesión, de la más reciente a la más antigua. Si no tiene ninguna, la lista va vacía.
 *     responses:
 *       200:
 *         description: Mis fotos, de la más reciente a la más antigua
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 photos: { type: array, items: { $ref: '#/components/schemas/ProgressPhoto' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', uploadSessionPhoto, controller.addPhoto);
router.get('/', controller.listPhotos);

/**
 * @openapi
 * /users/me/progress-photos/{photoId}:
 *   get:
 *     tags: [My progress photos]
 *     summary: Descarga una foto de mi progreso
 *     description: La imagen. No hay dirección pública, hace falta la sesión de su dueña. Si es de otra persona o no existe, responde 404.
 *     parameters:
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
 *   delete:
 *     tags: [My progress photos]
 *     summary: Borra una foto de mi progreso
 *     description: Borra la foto y su archivo del servidor de ficheros. Si es de otra persona o no existe, responde 404 y no se borra nada.
 *     parameters:
 *       - in: path
 *         name: photoId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: La foto y su archivo se han borrado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/:photoId', ValidateId('photoId'), controller.readPhoto);
router.delete('/:photoId', ValidateId('photoId'), controller.removePhoto);

export default router;
