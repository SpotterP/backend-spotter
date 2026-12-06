import express from 'express';
import controller from '../controllers/Meal';

import { Schemas, ValidateId, ValidateJoi, ValidateQuery } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';
import { MealAiGlobalLimiter, MealAiUserLimiter } from '../middleware/RateLimit';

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
 *       200: { description: Alimentos aproximados, gramos y calorías basadas en referencias USDA; cada referencia incluye su fuente y un token temporal de confirmación }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { description: Límite de estimaciones alcanzado }
 *       503: { description: El proveedor no está disponible }
 */
router.post('/estimate', MealAiGlobalLimiter, MealAiUserLimiter, ValidateJoi(Schemas.meal.estimate), controller.estimateMeal);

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
 *       201: { description: Comidas guardadas y total de calorías }
 *       401: { $ref: '#/components/responses/Unauthorized' }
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
 *       alimento: kcal por 100 g × gramos / 100, redondeadas. `date` (AAAA-MM-DD) es opcional: si no se envía
 *       es hoy. Si el alimento no existe, responde 404. Las calorías son aproximadas.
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
 *     description: Las comidas del día `date` (AAAA-MM-DD; si no se envía, hoy) con el total de calorías del día. Si no hay ninguna, la lista va vacía y el total es 0.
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
