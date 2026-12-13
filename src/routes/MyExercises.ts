import express from 'express';
import controller from '../controllers/MyExercises';
import { Schemas, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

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

export = router;
