import { NextFunction, Request, Response } from 'express';
import MusicService from '../services/MusicService';
import SessionService from '../services/SessionService';

// Controlador de la musica del propio usuario (/users/me/music) y de las canciones de un
// entrenamiento (POST /users/me/sessions/:sessionId/music).
// El usuario siempre es el del token (req.user.id). Los tokens de Spotify nunca salen de la API:
// aqui solo se devuelve el estado de la conexion, la playlist elegida y las canciones guardadas.

// Estado de la cuenta de musica: { music: null } si no hay ninguna conectada
const getStatus = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.status(200).json(await MusicService.getStatus(req.user!.id));
    } catch (error) {
        next(error);
    }
};

// Conectar con Spotify: canjea el codigo de autorizacion y guarda la conexion.
// El body ya viene validado por Joi; si Spotify rechaza el codigo, el servicio lanza un 422
const connectSpotify = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.status(200).json(await MusicService.connect(req.user!.id, req.body.code, req.body.redirectUri));
    } catch (error) {
        next(error);
    }
};

// Desconectar: revoca en Spotify (mejor esfuerzo) y borra la conexion. Responde 204 siempre
const disconnect = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await MusicService.disconnect(req.user!.id);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
};

// Playlists del usuario en Spotify
const listPlaylists = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.status(200).json(await MusicService.listPlaylists(req.user!.id));
    } catch (error) {
        next(error);
    }
};

// Elige la playlist del entreno
const selectPlaylist = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.status(200).json(await MusicService.selectPlaylist(req.user!.id, req.body.playlistId));
    } catch (error) {
        next(error);
    }
};

// Guarda en el entrenamiento las canciones que sonaron en Spotify durante el entreno.
// Si el entrenamiento no es del usuario (o no existe), 404
const attachSessionTracks = async (req: Request<{ sessionId: string }>, res: Response, next: NextFunction) => {
    try {
        const session = await MusicService.attachSessionTracks(req.user!.id, req.params.sessionId);

        if (!session) {
            return res.status(404).json({ message: 'not found' });
        }

        // Mismo formato que al leer un entrenamiento: con sus calorias y sus records
        const [withCalories] = await SessionService.withCalories(req.user!.id, [session]);
        const [withRecords] = await SessionService.withRecords(req.user!.id, [withCalories]);

        res.status(200).json({ session: withRecords });
    } catch (error) {
        next(error);
    }
};

export default { getStatus, connectSpotify, disconnect, listPlaylists, selectPlaylist, attachSessionTracks };
