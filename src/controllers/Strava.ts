import { NextFunction, Request, Response } from 'express';
import StravaService from '../services/StravaService';

// Controlador de la conexion con Strava del propio usuario (/users/me/strava).
// El usuario siempre es el del token (req.user.id). Los tokens de Strava nunca salen
// de la API: aqui solo se devuelve el estado de la conexion.

// Estado de la cuenta: conectado o no, si la integracion esta configurada y la url
// de autorizacion para conectar
const getStatus = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const status = await StravaService.getStatus(req.user!.id);

        res.status(200).json(status);
    } catch (error) {
        next(error);
    }
};

// Conectar: cambia el codigo de autorizacion que llego de Strava por los tokens.
// El codigo no vale: Joi ya ha respondido 422 si falta o no es texto.
// Si Strava lo rechaza, StravaService lanza un 422 con su codigo.
const connect = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await StravaService.connect(req.user!.id, req.body.code);

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

// Desconectar: borra los tokens guardados. Responde 200 aunque no estuviera conectada:
// el resultado es el mismo, la cuenta queda desconectada
const disconnect = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await StravaService.disconnect(req.user!.id);

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

export default { getStatus, connect, disconnect };