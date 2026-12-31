import express from 'express';
import controller from '../controllers/Food';

import { Schemas, ValidateQuery } from '../middleware/Joi';

// Ruta del catalogo de alimentos. Se monta en /foods (ver server.ts), con VerifyToken:
// cualquier sesion puede buscar alimentos, como pasa con los ejercicios.
const router = express.Router();

/**
 * @openapi
 * /foods:
 *   get:
 *     tags: [Foods]
 *     summary: Busca alimentos del catálogo
 *     description: >
 *       Devuelve los alimentos por orden alfabético, con sus calorías y sus macros (proteína, hidratos y grasas) por cada 100 g. Con `search` solo salen
 *       los que llevan ese texto en el nombre, sin fijarse en mayúsculas ni tildes (buscar `salmon` encuentra
 *       Salmón). Los alimentos del catálogo antiguo solo tienen calorías: los macros faltan en vez de ser 0. Si no hay ninguno, la lista va vacía.
 *     parameters:
 *       - { in: query, name: search, schema: { type: string }, example: pollo }
 *       - { in: query, name: page, schema: { type: integer, minimum: 1, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, minimum: 1, maximum: 100, default: 10 } }
 *     responses:
 *       200:
 *         description: Una página de alimentos
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 foods: { type: array, items: { $ref: '#/components/schemas/Food' } }
 *                 pagination: { type: object }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/', ValidateQuery(Schemas.query.food), controller.listFoods);

export = router;
