import express from 'express';
import controller from '../controllers/MyExercises';
import { Schemas, ValidateJoi, ValidateId } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';
import { ExercisePhotoGlobalLimiter, ExercisePhotoUserLimiter } from '../middleware/RateLimit';
import { uploadMealPhoto } from '../middleware/UploadMealPhoto';

const router = express.Router();
router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/exercises:
 *   get:
 *     tags: [My exercises]
 *     summary: Lista mis ejercicios propios
 *     responses:
 *       200: { description: Ejercicios propios de la cuenta }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/', controller.listMyExercises);

/**
 * @openapi
 * /users/me/exercises:
 *   post:
 *     tags: [My exercises]
 *     summary: Guarda un ejercicio propio
 *     description: >
 *       Si llega sin `mediaUrl` y se llama como un ejercicio del catálogo que tiene imagen (en inglés o en español,
 *       sin mirar mayúsculas ni acentos), se guarda con ese mismo GIF. Si no, queda sin imagen.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ExerciseInput' }
 *     responses:
 *       201: { description: Ejercicio guardado }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.post('/', ValidateJoi(Schemas.exercise.myCreate), controller.createMyExercise);

/**
 * @openapi
 * /users/me/exercises/suggest-photo:
 *   post:
 *     tags: [My exercises]
 *     summary: Propone ejercicios a partir de una foto
 *     description: >
 *       Recibe una foto de una máquina o de un espacio de gimnasio (multipart/form-data, campo `photo`).
 *       La IA de visión propone de uno a tres ejercicios con nombre, categoría, músculo, material e instrucciones
 *       cuando los conoce. Si la máquina permite varios, cada propuesta explica en `difference` lo que se ve que la
 *       distingue (el agarre, la posición). La foto no se guarda y esta ruta no guarda ningún ejercicio: para tener
 *       una propuesta como ejercicio propio se envía a POST /users/me/exercises.
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [photo]
 *             properties:
 *               photo:
 *                 type: string
 *                 format: binary
 *                 description: Foto (jpg, png o webp) de hasta 10 MB
 *     responses:
 *       200:
 *         description: Las propuestas
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 suggestions:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       name: { type: string, example: Jalón al pecho }
 *                       nameEn: { type: string, example: Lat pulldown }
 *                       category: { type: string, enum: [CHEST, BACK, LEGS, SHOULDERS, ARMS, CORE, CARDIO], example: BACK }
 *                       muscle: { type: string, example: dorsal ancho }
 *                       equipment: { type: string, example: polea alta }
 *                       instructions: { type: array, items: { type: string } }
 *                       difference: { type: string, example: Agarre ancho y torso inclinado hacia atrás }
 *                       mediaUrl: { type: string, description: 'GIF del ejercicio del catálogo que se llama igual, si lo hay. Es el que tendrá al guardarlo' }
 *                       mediaType: { type: string, enum: [IMAGE, GIF] }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { description: Falta la foto, el formato no vale, se pasa de tamaño o no se reconoce ningún ejercicio (con el motivo) }
 *       429: { description: Límite de propuestas por foto alcanzado }
 *       503: { description: La IA de imágenes no está configurada o no responde }
 */
router.post('/suggest-photo', ExercisePhotoGlobalLimiter, ExercisePhotoUserLimiter, uploadMealPhoto, controller.suggestFromPhoto);

/**
 * @openapi
 * /users/me/exercises/{exerciseId}/image:
 *   post:
 *     tags: [My exercises]
 *     summary: Genera la imagen del ejercicio a partir de la foto de la máquina
 *     description: >
 *       Recibe una foto de la máquina (multipart/form-data, campo `photo`). La IA genera un GIF 360x360
 *       con ilustración anatómica en grises sobre fondo blanco, igual que los del catálogo. Se guarda en el
 *       ejercicio (mediaUrl y mediaType: GIF). Si la generación falla, el ejercicio se queda sin imagen.
 *       422 si la foto no es imagen, falta o es demasiado grande. 503 si el servicio no está configurado.
 *     parameters:
 *       - in: path
 *         name: exerciseId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [photo]
 *             properties:
 *               photo:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: El ejercicio con su nueva imagen
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 exercise: { $ref: '#/components/schemas/Exercise' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       503: { description: Servicio de imágenes no disponible }
 */
router.post('/:exerciseId/image', ValidateId('exerciseId'), uploadMealPhoto, controller.generatePhotoImage);

export = router;
