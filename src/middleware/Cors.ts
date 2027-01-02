import cors from 'cors';
import { config } from '../config/config';

// Middleware de CORS: le dice al navegador desde qué origen se puede llamar a esta API.
// Los orígenes se configuran en el .env con CORS_ORIGIN (una lista separada por comas).
// Con una lista, la API acepta credenciales (la cookie del refresh token) solo desde esos orígenes:
// a cualquier otro no se le manda ni Allow-Origin ni Allow-Credentials.
// Con '*' no se aceptan credenciales: el navegador no las deja enviar a un origen comodín.
// De las peticiones OPTIONS (las que manda el navegador antes de la real) se encarga
// el propio paquete cors.
// X-Client la manda la app (también en web) para que el refresh token vuelva en el cuerpo en vez
// de en una cookie: package:http en web no envía cookies. Sin permitirla aquí, el navegador bloquea
// el login de la app web en el preflight.
const { origin: allowed } = config.cors;

export const Cors = cors((req, callback) => {
    const origin = req.headers.origin;
    const listed = allowed !== '*' && typeof origin === 'string' && allowed.includes(origin);

    callback(null, {
        origin: allowed === '*' ? '*' : listed,
        credentials: listed,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'X-Client']
    });
});
