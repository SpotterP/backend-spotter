import express from 'express';
import controller from '../controllers/Music';

import { Schemas, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de la musica del propio usuario. Se montan en /users/me/music (ver server.ts),
// antes que /users para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario conecta unicamente su cuenta.
//
// El flujo con Spotify: la app abre la pantalla de autorizacion de Spotify y recibe un codigo
// en su URL de vuelta; ese codigo se manda a POST /users/me/music/spotify y la API lo canjea por
// los tokens de Spotify, que se guardan solo en el servidor. La app nunca ve los tokens.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/music:
 *   get:
 *     tags: [My music]
 *     summary: Estado de mi cuenta de música
 *     description: >
 *       Devuelve `{ music: null }` si no hay ninguna cuenta de música conectada, o
 *       `{ music: { provider, accountName, playlist } }` con la cuenta conectada y la playlist
 *       elegida para el entreno (`playlist` es null si no se ha elegido). Los tokens de Spotify
 *       nunca salen de la API.
 *     responses:
 *       200:
 *         description: El estado de la conexión
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 music:
 *                   type: object
 *                   nullable: true
 *                   properties:
 *                     provider: { type: string, enum: [spotify], example: spotify }
 *                     accountName: { type: string, example: Marta }
 *                     playlist:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         id: { type: string, example: 37i9dQZF1DXcBWIGoYBM5M }
 *                         name: { type: string, example: Entreno }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *   delete:
 *     tags: [My music]
 *     summary: Desconecta mi cuenta de música
 *     description: >
 *       Revoca la autorización en Spotify (mejor esfuerzo: si Spotify falla, la conexión local se
 *       borra igual) y borra los tokens guardados. Responde 204 siempre que haya sesión USER,
 *       aunque no hubiera ninguna cuenta conectada.
 *     responses:
 *       204: { description: La cuenta desconectada. Sin cuerpo }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/', controller.getStatus);
router.delete('/', controller.disconnect);

/**
 * @openapi
 * /users/me/music/spotify:
 *   post:
 *     tags: [My music]
 *     summary: Conecta mi cuenta con Spotify
 *     description: >
 *       Canjea el código de autorización que Spotify devolvió a la app (`code`) por los tokens de
 *       acceso, que se guardan solo en el servidor, lee la cuenta de Spotify y guarda la conexión
 *       (sustituye la anterior si la había). Responde 200 con la cuenta conectada sin tokens, 422
 *       si el body no vale o Spotify rechaza el código, y 503 si Spotify no está configurado o no
 *       responde.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/MusicConnectInput' }
 *     responses:
 *       200:
 *         description: La cuenta conectada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 music:
 *                   type: object
 *                   properties:
 *                     provider: { type: string, enum: [spotify], example: spotify }
 *                     accountName: { type: string, example: Marta }
 *                     playlist: { type: object, nullable: true, example: null }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       503:
 *         description: Spotify no está configurado o no responde
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'Spotify no responde: inténtalo más tarde' }
 */
router.post('/spotify', ValidateJoi(Schemas.music.connect), controller.connectSpotify);

/**
 * @openapi
 * /users/me/music/playlists:
 *   get:
 *     tags: [My music]
 *     summary: Mis playlists de Spotify
 *     description: >
 *       Lista las playlists de la cuenta conectada en Spotify, con su número de canciones.
 *       Sin conexión responde 409; si Spotify no está configurado o no responde, 503.
 *     responses:
 *       200:
 *         description: Mis playlists
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 playlists:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string, example: 37i9dQZF1DXcBWIGoYBM5M }
 *                       name: { type: string, example: Entreno }
 *                       tracks: { type: integer, example: 12 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409:
 *         description: No hay ninguna cuenta de música conectada
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'No hay ninguna cuenta de música conectada' }
 *       503:
 *         description: Spotify no está configurado o no responde
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'Spotify no responde: inténtalo más tarde' }
 */
router.get('/playlists', controller.listPlaylists);

/**
 * @openapi
 * /users/me/music/playlist:
 *   put:
 *     tags: [My music]
 *     summary: Elige la playlist del entreno
 *     description: >
 *       Comprueba en Spotify que la playlist es de la cuenta conectada y la guarda como playlist
 *       del entreno. Responde 200 con el estado actualizado, 404 si la playlist no existe o es de
 *       otra persona, 409 si no hay cuenta conectada, 422 si el body no vale y 503 si Spotify no
 *       está configurado o no responde.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/MusicPlaylistInput' }
 *     responses:
 *       200:
 *         description: La playlist guardada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 music:
 *                   type: object
 *                   properties:
 *                     provider: { type: string, enum: [spotify], example: spotify }
 *                     accountName: { type: string, example: Marta }
 *                     playlist:
 *                       type: object
 *                       properties:
 *                         id: { type: string, example: 37i9dQZF1DXcBWIGoYBM5M }
 *                         name: { type: string, example: Entreno }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: No hay ninguna cuenta de música conectada
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'No hay ninguna cuenta de música conectada' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       503:
 *         description: Spotify no está configurado o no responde
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'Spotify no responde: inténtalo más tarde' }
 */
router.put('/playlist', ValidateJoi(Schemas.music.playlist), controller.selectPlaylist);

export = router;
