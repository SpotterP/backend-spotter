import express from 'express';
import controller from '../controllers/Meal';

import { Schemas, ValidateId, ValidateJoi, ValidateQuery } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';
import { MealAiGlobalLimiter, MealAiUserLimiter } from '../middleware/RateLimit';
import { uploadMealAudio } from '../middleware/UploadMealAudio';
import { uploadMealPhoto } from '../middleware/UploadMealPhoto';

// Rutas de las comidas que apunta el propio usuario. Se montan en /users/me/meals (ver server.ts),
// antes que /users para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario ve unicamente las suyas.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/meals/estimate:
 *   post:
 *     tags: [My meals]
 *     summary: Estima una comida descrita por texto
 *     description: Helmcode/Gemma elige referencias de USDA FoodData Central. Las claves permanecen en el backend. La propuesta se confirma con POST /users/me/meals/batch.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [description]
 *             properties:
 *               description: { type: string, minLength: 3, maxLength: 500, example: 'Un plato de pasta boloñesa' }
 *     responses:
 *       200: { description: Alimentos aproximados, gramos, calorías y macros (proteína, hidratos y grasas) basados en referencias USDA; cada referencia incluye su fuente y un token temporal de confirmación }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { description: Límite de estimaciones alcanzado }
 *       503: { description: El proveedor no está disponible }
 */
router.post('/estimate', MealAiGlobalLimiter, MealAiUserLimiter, ValidateJoi(Schemas.meal.estimate), controller.estimateMeal);

/**
 * @openapi
 * /users/me/meals/estimate-audio:
 *   post:
 *     tags: [My meals]
 *     summary: Estima una comida o un día entero a partir de un audio
 *     description: >
 *       Recibe una nota de voz (multipart/form-data, campo `audio`), la transcribe con Whisper en Helmcode y
 *       estima las calorías con Qwen 4 y USDA FoodData Central. Cada alimento se reparte entre desayuno,
 *       comida, cena y snack (si no queda claro, snack). El audio no se guarda. La propuesta se confirma con
 *       POST /users/me/meals/batch, una llamada por comida.
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [audio]
 *             properties:
 *               audio:
 *                 type: string
 *                 format: binary
 *                 description: Audio (webm, ogg, mpeg, mp4, wav o m4a) de hasta 15 MB
 *     responses:
 *       200: { description: Texto entendido, alimentos agrupados por comida, totales del día y un token temporal por alimento }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { description: Falta el audio, el formato no vale, se pasa de tamaño o no se ha entendido }
 *       429: { description: Límite de estimaciones alcanzado }
 *       503: { description: El proveedor no está disponible }
 */
router.post('/estimate-audio', MealAiGlobalLimiter, MealAiUserLimiter, uploadMealAudio, controller.estimateMealAudio);

/**
 * @openapi
 * /users/me/meals/estimate-photo:
 *   post:
 *     tags: [My meals]
 *     summary: Estima las calorías de una comida con una foto
 *     description: >
 *       Recibe una foto (multipart/form-data, campo `photo`). Qwen 4 reconoce los alimentos de la imagen
 *       y se buscan sus calorías en USDA FoodData Central. Cada alimento se reparte entre desayuno,
 *       comida, cena y snack (si no queda claro, snack). La foto no se guarda. La propuesta se confirma
 *       con POST /users/me/meals/batch, una llamada por comida.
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
 *                 description: Foto de la comida (jpg, png o webp) de hasta 10 MB
 *     responses:
 *       200: { description: Descripción de la foto, alimentos agrupados por comida, totales del día y un token temporal por alimento }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { description: Falta la foto, el formato no vale, se pasa de tamaño o no se reconoce comida }
 *       429: { description: Límite de estimaciones alcanzado }
 *       503: { description: El proveedor no está disponible }
 */
router.post('/estimate-photo', MealAiGlobalLimiter, MealAiUserLimiter, uploadMealPhoto, controller.estimateMealPhoto);

/**
 * @openapi
 * /users/me/meals/batch:
 *   post:
 *     tags: [My meals]
 *     summary: Guarda los alimentos confirmados de una comida
 *     description: Recibe alimentos del catálogo o tokens temporales de estimaciones USDA y los gramos revisados. Las calorías se calculan en el backend.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [items]
 *             properties:
 *               items:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 8
 *                 items:
 *                   type: object
 *                   required: [grams]
 *                   properties:
 *                     food: { type: string, example: '6ab2d1ad9ada2730451295a7' }
 *                     estimateToken: { type: string, description: Token devuelto por /estimate; caduca a los 15 minutos }
 *                     grams: { type: number, example: 150 }
 *               date: { type: string, example: '2026-12-02' }
 *               mealTime: { type: string, enum: [desayuno, comida, cena, snack] }
 *     responses:
 *       201:
 *         description: Comidas guardadas y los totales del día
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 meals: { type: array, items: { $ref: '#/components/schemas/Meal' } }
 *                 totalCalories: { type: integer, example: 546 }
 *                 totalProtein: { type: number, example: 46.5 }
 *                 totalCarbs: { type: number, example: 0 }
 *                 totalFat: { type: number, example: 5.4 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.post('/batch', ValidateJoi(Schemas.meal.batchCreate), controller.createMeals);

/**
 * @openapi
 * /users/me/meals:
 *   post:
 *     tags: [My meals]
 *     summary: Apunta una comida
 *     description: >
 *       Se envía el alimento (su id, de `GET /foods`) y los gramos. Las calorías se calculan con las del
 *       alimento: kcal por 100 g × gramos / 100, redondeadas. La proteína, los hidratos y las grasas se
 *       calculan igual (gramos por 100 g × gramos / 100), redondeados a una décima; si el alimento no los
 *       tiene, la comida se guarda sin ellos. `date` (AAAA-MM-DD) es opcional: si no se envía es hoy, y debe
 *       estar dentro de un rango razonable (hasta 3 años atrás y 7 días adelante; fuera de rango responde 422). Si el
 *       alimento no existe, responde 404. Las calorías y los macros son aproximados.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/MealInput' }
 *     responses:
 *       201:
 *         description: La comida apuntada, con su alimento y sus calorías
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 meal: { $ref: '#/components/schemas/Meal' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My meals]
 *     summary: Mis comidas de un día
 *     description: Las comidas del día `date` (AAAA-MM-DD; si no se envía, hoy) con los totales del día de calorías, proteína, hidratos y grasas. Si no hay ninguna, la lista va vacía y los totales son 0. Las comidas antiguas, sin macros, salen sin esos campos y no suman en los totales.
 *     parameters:
 *       - { in: query, name: date, schema: { type: string, example: '2026-12-02' } }
 *     responses:
 *       200:
 *         description: Las comidas del día
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 date: { type: string, example: '2026-12-02' }
 *                 meals: { type: array, items: { $ref: '#/components/schemas/Meal' } }
 *                 totalCalories: { type: integer, example: 546 }
 *                 totalProtein: { type: number, example: 46.5 }
 *                 totalCarbs: { type: number, example: 56.4 }
 *                 totalFat: { type: number, example: 6 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.post('/', ValidateJoi(Schemas.meal.create), controller.createMeal);
router.get('/', ValidateQuery(Schemas.query.meal), controller.listMeals);

/**
 * @openapi
 * /users/me/meals/{mealId}:
 *   delete:
 *     tags: [My meals]
 *     summary: Borra una comida
 *     description: Solo se puede borrar una comida propia. Si es de otro usuario o no existe, responde 404.
 *     parameters:
 *       - { in: path, name: mealId, required: true, schema: { type: string } }
 *     responses:
 *       204: { description: Comida borrada }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.delete('/:mealId', ValidateId('mealId'), controller.deleteMeal);

export = router;
