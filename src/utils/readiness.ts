// Calculo de la readiness del dia: si la persona llega descansada o conviene bajar el ritmo.
// Son reglas sencillas y explicables: cada dato suma o resta puntos y deja escrito su motivo.
// Es una orientacion; no diagnostica nada ni cambia el plan.

export type ReadinessLevel = 'GREEN' | 'YELLOW' | 'RED';
export type ReadinessEffect = 'FAVOR' | 'CONTRA' | 'NEUTRAL';
export type ReadinessRecommendation = 'INCREASE_MODERATE' | 'MAINTAIN' | 'REDUCE';

// Lo que hace falta para calcularla. Todo es opcional: se usa lo que exista
export interface ReadinessInput {
    // Las señales de hoy
    sleepHours?: number;
    hrvMs?: number;
    mood?: number;
    // HRV de los dias anteriores, para saber cual es su nivel habitual
    previousHrv: number[];
    // RPE de las series de trabajo de los ultimos dias y cuantas sesiones hubo
    recentRpe: number[];
    recentSessions: number;
    // Calorias de ayer y objetivo diario, si los hay
    yesterdayCalories?: number;
    calorieGoal?: number;
    // Pesos de los ultimos 14 dias, del mas antiguo al mas reciente
    weights: number[];
}

export interface ReadinessSignalUsed {
    key: 'sleep' | 'hrv' | 'mood' | 'load' | 'meals' | 'weight';
    value: number;
    unit: string;
    effect: ReadinessEffect;
    reason: string;
}

// Con menos de 3 dias de HRV anteriores no hay nivel habitual con el que comparar
const MIN_HRV_DAYS = 3;

const avg = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const round = (value: number, decimals = 1) => Math.round(value * 10 ** decimals) / 10 ** decimals;

export const computeReadiness = (input: ReadinessInput) => {

    const signals: ReadinessSignalUsed[] = [];
    // Los puntos de cada señal: positivos a favor, negativos en contra
    let score = 0;
    let strongContra = false;

    const add = (signal: ReadinessSignalUsed, points: number) => {
        signals.push(signal);
        score += points;
        if (points <= -2) strongContra = true;
    };

    // Las tres señales del dia que cuentan para saber si hay datos suficientes
    let core = 0;
    const missing: string[] = [];

    // Sueño
    if (input.sleepHours === undefined) {
        missing.push('sleep');
    } else {
        core++;
        const h = input.sleepHours;
        if (h >= 7) add({ key: 'sleep', value: h, unit: 'h', effect: 'FAVOR', reason: `Has dormido ${h} h, suficiente para recuperarte` }, 1);
        else if (h >= 6) add({ key: 'sleep', value: h, unit: 'h', effect: 'NEUTRAL', reason: `Has dormido ${h} h, algo justo` }, 0);
        else add({ key: 'sleep', value: h, unit: 'h', effect: 'CONTRA', reason: `Has dormido solo ${h} h, poco para recuperarte` }, -2);
    }

    // HRV: se compara con su propio nivel habitual
    if (input.hrvMs === undefined) {
        missing.push('hrv');
    } else if (input.previousHrv.length < MIN_HRV_DAYS) {
        missing.push('hrv_baseline');
    } else {
        core++;
        const usual = avg(input.previousHrv);
        const ratio = input.hrvMs / usual;
        const detail = `tu HRV de hoy (${input.hrvMs} ms) frente a tu nivel habitual (${round(usual, 0)} ms)`;
        if (ratio >= 0.95) add({ key: 'hrv', value: input.hrvMs, unit: 'ms', effect: 'FAVOR', reason: `Está cerca o por encima de tu nivel habitual: ${detail}` }, 1);
        else if (ratio >= 0.85) add({ key: 'hrv', value: input.hrvMs, unit: 'ms', effect: 'NEUTRAL', reason: `Algo por debajo de lo habitual: ${detail}` }, 0);
        else add({ key: 'hrv', value: input.hrvMs, unit: 'ms', effect: 'CONTRA', reason: `Ha caído respecto a lo habitual: ${detail}` }, -2);
    }

    // Ánimo
    if (input.mood === undefined) {
        missing.push('mood');
    } else {
        core++;
        const m = input.mood;
        if (m >= 4) add({ key: 'mood', value: m, unit: '/5', effect: 'FAVOR', reason: `Te sientes bien (ánimo ${m} de 5)` }, 1);
        else if (m === 3) add({ key: 'mood', value: m, unit: '/5', effect: 'NEUTRAL', reason: 'Tu ánimo es normal (3 de 5)' }, 0);
        else add({ key: 'mood', value: m, unit: '/5', effect: 'CONTRA', reason: `Tu ánimo está bajo (${m} de 5)` }, -2);
    }

    // Carga reciente: el RPE de los ultimos 3 dias y, si no hay RPE, cuantas sesiones hubo
    if (input.recentRpe.length > 0) {
        const rpe = round(avg(input.recentRpe));
        if (rpe >= 8.5) add({ key: 'load', value: rpe, unit: 'RPE', effect: 'CONTRA', reason: `Tus últimas sesiones fueron muy exigentes (RPE medio ${rpe})` }, -2);
        else if (rpe >= 7.5) add({ key: 'load', value: rpe, unit: 'RPE', effect: 'CONTRA', reason: `Tus últimas sesiones fueron exigentes (RPE medio ${rpe})` }, -1);
        else if (rpe <= 6.5) add({ key: 'load', value: rpe, unit: 'RPE', effect: 'FAVOR', reason: `Tu carga reciente es moderada (RPE medio ${rpe})` }, 1);
        else add({ key: 'load', value: rpe, unit: 'RPE', effect: 'NEUTRAL', reason: `Tu carga reciente es normal (RPE medio ${rpe})` }, 0);
    } else if (input.recentSessions >= 3) {
        add({ key: 'load', value: input.recentSessions, unit: 'sesiones', effect: 'CONTRA', reason: `Has entrenado ${input.recentSessions} veces en los últimos 3 días` }, -1);
    }

    // Comidas: solo si ayer apunto comidas y tiene objetivo de calorias
    if (input.yesterdayCalories !== undefined && input.calorieGoal && input.yesterdayCalories < input.calorieGoal * 0.6) {
        add({ key: 'meals', value: input.yesterdayCalories, unit: 'kcal', effect: 'CONTRA', reason: `Ayer apuntaste ${input.yesterdayCalories} kcal, bastante menos que tu objetivo de ${input.calorieGoal}` }, -1);
    }

    // Peso: una bajada de mas del 2% en dos semanas
    if (input.weights.length >= 2) {
        const first = input.weights[0];
        const last = input.weights[input.weights.length - 1];
        const change = ((last - first) / first) * 100;
        if (change <= -2) add({ key: 'weight', value: round(change), unit: '%', effect: 'CONTRA', reason: `Tu peso ha bajado un ${round(-change)}% en dos semanas` }, -1);
    }

    const note = 'Es una orientación a partir de tus datos: no diagnostica lesiones ni cambia tu plan por sí sola.';

    // Sin al menos dos de las tres señales del dia no se valora: no se enseña un verde sin confirmar
    if (core < 2) {
        return {
            level: null,
            enoughData: false,
            recommendation: null,
            summary: 'Faltan datos para valorar tu descanso. Comparte tu sueño, tu HRV o tu ánimo de hoy.',
            signals,
            missing,
            note
        };
    }

    const hasFavor = signals.some((s) => s.effect === 'FAVOR');
    const hasContra = signals.some((s) => s.effect === 'CONTRA');

    let level: ReadinessLevel = 'YELLOW';
    if (score >= 2 && !strongContra) level = 'GREEN';
    else if (score <= -4 || (score <= -3 && !hasFavor)) level = 'RED';

    const recommendation: ReadinessRecommendation = level === 'GREEN' ? 'INCREASE_MODERATE' : level === 'RED' ? 'REDUCE' : 'MAINTAIN';

    let summary: string;
    if (level === 'GREEN') summary = 'Llegas descansado: puedes mantener tu plan y, si te encuentras bien, subir un poco la intensidad.';
    else if (level === 'RED') summary = 'Varias señales aconsejan bajar la intensidad hoy.';
    else if (hasFavor && hasContra) summary = 'Las señales son contradictorias: lo prudente es mantener o ir con cuidado, según cómo te encuentres.';
    else summary = 'Tus señales son normales: mantén tu plan.';

    return { level, enoughData: true, recommendation, summary, signals, missing, note };
};
