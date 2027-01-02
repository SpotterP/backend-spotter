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

// La ruta publica de entrenamientos compartidos (/shared) tiene su propio contador por IP
export const SharedLimiter = rateLimit({
    windowMs: config.security.sharedRateLimitWindowMinutes * 60 * 1000,
    limit: config.security.sharedRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Demasiadas peticiones. Espera unos minutos y vuelve a probar', code: 'TOO_MANY_REQUESTS' }
});

const tooManyAiRequests = {
    message: 'Has alcanzado el límite de estimaciones. Espera un poco y vuelve a probar',
    code: 'TOO_MANY_REQUESTS'
};

// Limita por usuario autenticado: cambiar de IP no permite multiplicar las solicitudes.
export const MealAiUserLimiter = rateLimit({
    windowMs: config.security.mealAiRateLimitWindowMinutes * 60 * 1000,
    limit: config.security.mealAiRateLimitMax,
    keyGenerator: (req) => `meal-ai:user:${req.user?.id ?? 'unauthenticated'}`,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: tooManyAiRequests
});

// Tope global por proceso: cada estimación puede generar hasta ocho búsquedas USDA.
// En un despliegue con varias réplicas, debe compartirse el store del limitador.
export const MealAiGlobalLimiter = rateLimit({
    windowMs: config.security.mealAiGlobalRateLimitWindowMinutes * 60 * 1000,
    limit: config.security.mealAiGlobalRateLimitMax,
    keyGenerator: () => 'meal-ai:global',
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: tooManyAiRequests
});

// Las propuestas de ejercicios por foto usan la misma IA, pero con sus propios contadores:
// asi no se gastan el limite de las estimaciones de comidas y al reves.
export const ExercisePhotoUserLimiter = rateLimit({
    windowMs: config.security.mealAiRateLimitWindowMinutes * 60 * 1000,
    limit: config.security.mealAiRateLimitMax,
    keyGenerator: (req) => `exercise-photo:user:${req.user?.id ?? 'unauthenticated'}`,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Has alcanzado el límite de propuestas por foto. Espera un poco y vuelve a probar', code: 'TOO_MANY_REQUESTS' }
});

export const ExercisePhotoGlobalLimiter = rateLimit({
    windowMs: config.security.mealAiGlobalRateLimitWindowMinutes * 60 * 1000,
    limit: config.security.mealAiGlobalRateLimitMax,
    keyGenerator: () => 'exercise-photo:global',
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Has alcanzado el límite de propuestas por foto. Espera un poco y vuelve a probar', code: 'TOO_MANY_REQUESTS' }
});
