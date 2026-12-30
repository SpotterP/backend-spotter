import express from 'express';
import controller from '../controllers/Pets';

// Catalogo de mascotas: las especies estaticas que ofrece la API. Se monta en /pets (ver server.ts).
// Lo consulta cualquier sesion, igual que el catalogo de alimentos; aqui no se escribe nada.
const router = express.Router();

/**
 * @openapi
 * /pets:
 *   get:
 *     tags: [Pets]
 *     summary: Catalogo de mascotas
 *     description: >
 *       La lista estatica de especies que ofrece la API: cada una con su id estable, su nombre en
 *       español y su estilo (`masculino` o `mono`). El dibujo de cada mascota queda en la app y la web;
 *       aqui solo se sirven los datos.
 *     responses:
 *       200:
 *         description: El catalogo con todas las especies
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 pets:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/PetSpecies' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.get('/', controller.listPetSpecies);

export default router;