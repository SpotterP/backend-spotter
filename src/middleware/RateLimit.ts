import { rateLimit } from 'express-rate-limit';
import { config } from '../config/config';

// Limite de intentos por IP, para frenar a quien prueba contraseñas sin parar.
// Al pasarse del limite responde 429 con la cabecera Retry-After (segundos que faltan).
const limiter = (max: number) =>
    rateLimit({
        windowMs: config.security.authRateLimitWindowMinutes * 60 * 1000,
        limit: max,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { message: 'Demasiados intentos. Espera unos minutos y vuelve a probar', code: 'TOO_MANY_REQUESTS' }
    });

// Login, login del backoffice y registro comparten el mismo contador
export const AuthLimiter = limiter(config.security.authRateLimitMax);

// El refresh se hace solo, cada vez que caduca el token, y varias personas pueden compartir
// IP (una clase, una oficina). Por eso tiene un limite mas alto, con su propio contador.
export const RefreshLimiter = limiter(config.security.authRateLimitMax * 6);
