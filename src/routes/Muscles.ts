import express from 'express';
import controller from '../controllers/Muscles';

// Catálogo de músculos por grupo, parte y subparte. Se monta en /muscles (ver server.ts).
// Lo consulta cualquier sesión autenticada, igual que el catálogo de mascotas; aquí no se escribe nada.
const router = express.Router();

/**
 * @openapi
 * /muscles:
 *   get:
 *     tags: [Muscles]
 *     summary: Catálogo jerárquico de músculos
 *     description: >
 *       La jerarquía estática de músculos que ofrece la API: cada grupo muscular con sus partes y,
 *       debajo de cada parte, sus componentes (subpartes), con su id estable, su nombre en español
 *       y la parte y el grupo a los que pertenecen.
 *     responses:
 *       200:
 *         description: El catálogo completo de grupos, partes y subpartes musculares
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [muscles]
 *               properties:
 *                 muscles:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/MuscleGroup' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.get('/', controller.listMuscles);

export default router;
