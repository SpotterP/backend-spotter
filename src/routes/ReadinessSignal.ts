import express from 'express';
import controller from '../controllers/ReadinessSignal';

import { Schemas, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de las señales de readiness del propio usuario. Se montan en /users/me/readiness/signals (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario guarda y ve unicamente sus señales.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/readiness/signals:
 *   post:
 *     tags: [My readiness]
 *     summary: Guarda mis señales del día (sueño, HRV y ánimo)
 *     description: >
 *       Se envía al menos un dato: `sleepHours` (0 a 24), `hrvMs` (0 o más) o `mood` (entero de 1 a 5).
 *       `date` (AAAA-MM-DD) es opcional: si no se envía es hoy. `source` (HEALTH_CONNECT, APPLE_HEALTH o MANUAL)
 *       es opcional y por defecto MANUAL. Responde 201 la primera vez que se guarda un día. Si ya había señales
 *       de ese día, se actualizan los datos enviados, no se crea otro registro y responde 200.
 *       Un dato fuera de rango responde 422. El dueño es siempre el usuario de la sesión.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ReadinessSignalInput' }
 *     responses:
 *       200: { $ref: '#/components/responses/ReadinessSignalOne' }
 *       201: { $ref: '#/components/responses/ReadinessSignalOne' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   get:
 *     tags: [My readiness]
 *     summary: Mis señales recientes
 *     description: >
 *       Las señales de los últimos 30 días guardados del usuario de la sesión, de la más reciente a la más antigua,
 *       con su fecha y su fuente. Si no tiene ninguna, la lista va vacía (no es un 404).
 *     responses:
 *       200:
 *         description: Mis señales, de la más reciente a la más antigua
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 signals: { type: array, items: { $ref: '#/components/schemas/ReadinessSignal' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/', ValidateJoi(Schemas.readinessSignal.save), controller.saveMySignals);
router.get('/', controller.listMySignals);

export default router;
