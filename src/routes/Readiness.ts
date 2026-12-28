import express from 'express';
import controller from '../controllers/Readiness';

import { Schemas, ValidateQuery } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Ruta de la readiness del propio usuario. Se monta en /users/me/readiness (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario ve unicamente su readiness.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/readiness/today:
 *   get:
 *     tags: [My readiness]
 *     summary: Mi readiness de hoy y la intensidad recomendada
 *     description: >
 *       Valora si llego descansado o conviene bajar el ritmo, con sueño, HRV (frente a su nivel habitual), ánimo,
 *       RPE de los últimos 3 días y, si existen, las comidas de ayer y la tendencia de peso. Devuelve el nivel
 *       (`GREEN`, `YELLOW` o `RED`), la recomendación (`INCREASE_MODERATE`, `MAINTAIN` o `REDUCE`), las señales
 *       usadas con su motivo legible y un resumen. Si no hay datos suficientes (menos de dos de sueño, HRV con nivel
 *       habitual y ánimo), `enoughData` es false, `level` y `recommendation` son null y `missing` dice qué falta.
 *       Es una orientación: no diagnostica ni cambia el plan. `date` (AAAA-MM-DD) es opcional: por defecto hoy.
 *     parameters:
 *       - in: query
 *         name: date
 *         schema: { type: string, example: '2026-12-28' }
 *     responses:
 *       200: { $ref: '#/components/responses/ReadinessOne' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/today', ValidateQuery(Schemas.query.readiness), controller.getMyReadiness);

export default router;
