import express from 'express';
import controller from '../controllers/Shared';

// Ruta publica de los entrenamientos compartidos con un enlace. Se monta en /shared (ver server.ts),
// sin VerifyToken y con limite de peticiones por IP. Es la unica ruta publica de la API que lee datos de un usuario
// y es de solo lectura: no devuelve el email ni nada del perfil, solo su nombre.
const router = express.Router();

/**
 * @openapi
 * /shared/sessions/{token}:
 *   get:
 *     tags: [Shared]
 *     summary: Abre un entrenamiento compartido con un enlace
 *     description: >
 *       Pública: no hace falta iniciar sesión. Devuelve la fecha, los ejercicios con sus series y el nombre de quien lo hizo
 *       (nunca su email). Si el código no existe, el usuario dejó de compartirlo o borró su cuenta, responde 404.
 *       Tiene límite de peticiones por IP: al pasarse responde 429 con `Retry-After`.
 *     security: []
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: El entrenamiento compartido
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 session:
 *                   type: object
 *                   properties:
 *                     startedAt: { type: string, format: date-time }
 *                     finishedAt: { type: string, format: date-time }
 *                     user:
 *                       type: object
 *                       properties:
 *                         name: { type: string, example: Marta }
 *                     exercises:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           exercise:
 *                             type: object
 *                             properties:
 *                               name: { type: string, example: Sentadilla }
 *                               nameEn: { type: string, nullable: true }
 *                               nameCa: { type: string, nullable: true }
 *                               category: { type: string, example: LEGS }
 *                               mediaUrl: { type: string, nullable: true }
 *                               mediaType: { type: string, nullable: true }
 *                           sets:
 *                             type: array
 *                             items:
 *                               type: object
 *                               properties:
 *                                 reps: { type: integer, example: 10 }
 *                                 weight: { type: number, example: 60 }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       429: { description: Demasiadas peticiones }
 */
router.get('/sessions/:token', controller.readSharedSession);

export = router;
