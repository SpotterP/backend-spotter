import express from 'express';
import controller from '../controllers/Pets';

import { Schemas, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de la mascota actual del usuario. Se montan en /users/me/pet (ver server.ts)
// ANTES que /users, para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario elige y ve unicamente su mascota.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/pet:
 *   get:
 *     tags: [My pet]
 *     summary: Mi mascota actual
 *     description: >
 *       Devuelve la especie que ha elegido el usuario de la sesion, con su id, su nombre y su estilo.
 *       Si aun no ha elegido ninguna, `pet` es null (no es un 404): la app decide que mostrar.
 *     responses:
 *       200:
 *         description: La mascota actual, o null si aun no se ha elegido ninguna
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 pet:
 *                   nullable: true
 *                   allOf:
 *                     - { $ref: '#/components/schemas/PetSpecies' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *   put:
 *     tags: [My pet]
 *     summary: Elijo mi mascota
 *     description: >
 *       Guarda la especie elegida (el id de una especie del catalogo, por ejemplo `dragon`).
 *       El usuario es siempre el del token: cualquier id de usuario en el cuerpo se rechaza con 422.
 *       Una especie que no existe en el catalogo tambien responde 422 y no guarda nada.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/PetChooseInput' }
 *     responses:
 *       200:
 *         description: La mascota actual ya guardada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 pet: { $ref: '#/components/schemas/PetSpecies' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.get('/', controller.getMyPet);
router.put('/', ValidateJoi(Schemas.pet.choose), controller.chooseMyPet);

export default router;