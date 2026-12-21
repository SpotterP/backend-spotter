import express from 'express';
import controller from '../controllers/Stats';

// Estadisticas de uso. Se monta en /stats (ver server.ts), con VerifyToken: cualquier sesion puede verlas.
const router = express.Router();

/**
 * @openapi
 * /stats/online:
 *   get:
 *     tags: [Stats]
 *     summary: Cuántos usuarios hay conectados ahora
 *     description: >
 *       Cuenta los usuarios que han hecho algo con la sesión iniciada en los últimos minutos (5 por defecto).
 *       Cuenta cuentas, no navegadores: una persona con dos pestañas cuenta una vez.
 *     responses:
 *       200:
 *         description: Usuarios conectados
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 online: { type: integer, example: 3 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.get('/online', controller.readOnline);

export = router;
