import express from 'express';

import controller from '../controllers/WorkoutTemplate';
import { ValidateId } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Plantillas de rutina. Se montan en /workout-templates (ver server.ts), con VerifyToken.
// Las plantillas las carga el seed; aqui solo se leen y se copian.
const router = express.Router();

/**
 * @openapi
 * /workout-templates:
 *   get:
 *     tags: [Workout templates]
 *     summary: Lista las plantillas de rutina
 *     description: >
 *       Rutinas ya hechas (full body, empuje, tirón, pierna) que se pueden copiar a las propias. Las ve cualquier
 *       usuario con token. Cada una lleva su nombre, su descripción y sus ejercicios completos con sus series y
 *       repeticiones, en el orden de la rutina. Van ordenadas por nombre.
 *     responses:
 *       200:
 *         description: Las plantillas
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 templates:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       _id: { type: string, example: 6ab2d1ad9ada2730451295a7 }
 *                       name: { type: string, example: Full body }
 *                       description: { type: string, example: Todo el cuerpo en una sesión }
 *                       exercises:
 *                         type: array
 *                         items:
 *                           type: object
 *                           properties:
 *                             exercise:
 *                               type: object
 *                               properties:
 *                                 _id: { type: string }
 *                                 name: { type: string, example: Sentadilla }
 *                                 category: { type: string, example: LEGS }
 *                             sets: { type: integer, example: 3 }
 *                             reps: { type: integer, example: 10 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.get('/', controller.listTemplates);

/**
 * @openapi
 * /workout-templates/{templateId}/copy:
 *   post:
 *     tags: [Workout templates]
 *     summary: Copia una plantilla a mis rutinas
 *     description: >
 *       Crea una rutina nueva que es del usuario de la sesión, con el nombre, la descripción y los ejercicios (con sus
 *       series y repeticiones) de la plantilla, y sin días. Si el usuario ya tiene una rutina con ese nombre, la copia se
 *       llama «nombre (2)», «nombre (3)»... La copia es independiente: cambiarla no toca la plantilla. Los ejercicios que
 *       ya no están en el catálogo se saltan. Solo para el rol USER. Si la plantilla no existe, 404.
 *     parameters:
 *       - in: path
 *         name: templateId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       201:
 *         description: La rutina nueva, con sus ejercicios completos
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 workout: { $ref: '#/components/schemas/WorkoutPopulated' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.post('/:templateId/copy', RequireRole('USER'), ValidateId('templateId'), controller.copyTemplate);

export = router;
