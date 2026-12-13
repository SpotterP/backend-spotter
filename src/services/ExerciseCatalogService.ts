import { Types } from 'mongoose';
import Exercise, { EXERCISE_CATEGORIES, ExerciseCategory } from '../models/Exercise';
import Logging from '../library/Logging';
import * as StorageService from './StorageService';
import { translateToCatalan, translationAvailable } from './TranslationService';

// Importa a Spotter el catalogo publico de ejercicios (repo ExerciseGymGifsDB): nombre e instrucciones en
// español e ingles (el catalan lo traduce la IA del backend y se corrige a mano en src/data/catalan-overrides.ts), y el GIF de cada ejercicio, que se COPIA a nuestro servidor de ficheros: los clientes
// nunca ven la direccion del CDN de origen.
//
// Se puede repetir las veces que haga falta: cada ejercicio se identifica por su externalId (el id del
// catalogo), asi que una segunda pasada no duplica nada ni vuelve a subir lo que ya esta.

// Un ejercicio del catalogo, ya con los dos idiomas juntos
export interface CatalogEntry {
    id: string;
    nameEs: string;
    nameEn: string;
    bodyPart: string;
    muscle: string;
    equipment: string;
    instructionsEs: string[];
    instructionsEn: string[];
    file: string;
}

// Lo que cuenta la importacion al terminar
export interface ImportSummary {
    created: number;
    updated: number;
    unchanged: number;
    mediaUploaded: number;
    skippedDeleted: number;
    removed: number;
    // Cadenas unicas (español) traducidas al catalan con exito en esta pasada
    translated: number;
    // Solo en --dry-run: cadenas unicas que faltan por traducir (en una pasada real es 0)
    toTranslate: number;
    failed: { id: string; reason: string }[];
}

export interface ImportOptions {
    dryRun: boolean;
    concurrency: number;
    // Baja el GIF de un ejercicio. En los tests y en el comando es un fetch al catalogo
    downloadGif: (file: string) => Promise<Buffer>;
    // Correcciones a mano del catalan, por externalId. Ganan siempre sobre la IA y sobre lo guardado
    catalanOverrides?: CatalanOverrides;
}

export type CatalanOverrides = Record<string, { name?: string; instructions?: string[] }>;

// Lo que tiene que quedar en catalan para un ejercicio, calculado antes del bucle
interface CatalanPlan {
    nameCa: string | null;
    instructionsCa: string[];
    // Texto en español que falta traducir (null / false si no hace falta). En dry-run se quedan asi: es lo pendiente
    nameFrom: string | null;
    stepsFrom: boolean;
}

// Parte del cuerpo del catalogo -> categoria de Spotter. Los nombres de las categorias coinciden con los suyos
const CATEGORY_BY_BODY_PART: Record<string, ExerciseCategory> = {
    chest: 'CHEST',
    back: 'BACK',
    legs: 'LEGS',
    shoulders: 'SHOULDERS',
    arms: 'ARMS',
    core: 'CORE',
    cardio: 'CARDIO'
};

export const categoryFor = (bodyPart: string): ExerciseCategory => {

    const category = CATEGORY_BY_BODY_PART[bodyPart];

    if (!category || !EXERCISE_CATEGORIES.includes(category)) {

        throw new Error(`parte del cuerpo desconocida: ${bodyPart}`);
    }

    return category;
};

// Clave del GIF en el servidor de ficheros. Es plana (sin barras) y fija por ejercicio: asi repetir la
// importacion no genera archivos nuevos, y StorageService.keyFromUrl la sigue entendiendo
export const mediaKeyFor = (entry: CatalogEntry): string => `catalog-${entry.id.replace(/\//g, '-')}.gif`;

// Baja el JSON de un idioma
const fetchLanguage = async (baseUrl: string, lang: 'es' | 'en') => {

    const response = await fetch(`${baseUrl}/api/${lang}/exercises.json`);

    if (!response.ok) {

        throw new Error(`No se pudo bajar el catalogo en ${lang}: ${response.status}`);
    }

    return ((await response.json()) as { exercises: Record<string, any>[] }).exercises;
};

// Baja el catalogo en español e ingles y junta cada ejercicio por su id
export const loadCatalog = async (baseUrl: string): Promise<CatalogEntry[]> => {

    const [es, en] = await Promise.all([fetchLanguage(baseUrl, 'es'), fetchLanguage(baseUrl, 'en')]);
    const english = new Map(en.map((exercise) => [exercise.id, exercise]));

    return es.map((exercise) => {

        const translated = english.get(exercise.id);

        if (!translated) {

            throw new Error(`El ejercicio ${exercise.id} no esta en el catalogo en ingles`);
        }

        return {
            id: exercise.id,
            nameEs: exercise.name,
            nameEn: translated.name,
            bodyPart: exercise.bodyPart,
            muscle: exercise.muscle,
            equipment: exercise.equipment,
            instructionsEs: exercise.instructions ?? [],
            instructionsEn: translated.instructions ?? [],
            file: exercise.file
        };
    });
};

// Descarga con reintentos: se reintenta un fallo de red o un 5xx, pero no un 404 (el GIF no existe)
export const downloadFrom = (baseUrl: string) => async (file: string): Promise<Buffer> => {

    let lastError = 'sin respuesta';

    for (let attempt = 1; attempt <= 3; attempt++) {

        try {
            const response = await fetch(`${baseUrl}/${file}`);

            if (response.ok) {

                return Buffer.from(await response.arrayBuffer());
            }

            lastError = `HTTP ${response.status}`;

            if (response.status < 500) {

                break;
            }
        } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
        }

        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }

    throw new Error(`no se pudo bajar ${file}: ${lastError}`);
};

const sameList = (a: string[] | undefined, b: string[]) => a !== undefined && a.length === b.length && a.every((value, index) => value === b[index]);

// El nombre en español es unico entre los ejercicios activos y el catalogo repite 44. Los repetidos (y los que
// chocan con un ejercicio que ya existe) llevan entre parentesis el nombre en ingles, que no se repite;
// en ultimo extremo, el id del catalogo
const nameCandidates = (entry: CatalogEntry, repeated: Set<string>): string[] => {

    const plain = repeated.has(entry.nameEs) ? [] : [entry.nameEs];

    return [...plain, `${entry.nameEs} (${entry.nameEn})`, `${entry.nameEs} (${entry.id})`];

};

const isDuplicateOn = (error: any, field: string) => error?.code === 11000 && field in (error.keyPattern ?? {});

// Descarga y sube el GIF de un ejercicio. Devuelve su direccion en nuestro servidor de ficheros
const copyGif = async (entry: CatalogEntry, options: ImportOptions): Promise<string> => {

    const bytes = await options.downloadGif(entry.file);

    return StorageService.uploadObject(mediaKeyFor(entry), bytes, 'image/gif');
};

const createOne = async (entry: CatalogEntry, repeated: Set<string>, plan: CatalanPlan, summary: ImportSummary, options: ImportOptions) => {

    let mediaUrl: string | null = null;

    if (!options.dryRun) {

        try {
            mediaUrl = await copyGif(entry, options);
            summary.mediaUploaded++;
        } catch (error) {
            summary.failed.push({ id: entry.id, reason: error instanceof Error ? error.message : String(error) });
        }
    } else {
        summary.mediaUploaded++;
    }

    if (options.dryRun) {

        summary.created++;

        return;
    }

    for (const name of nameCandidates(entry, repeated)) {

        try {
            await Exercise.create({
                name,
                nameEn: entry.nameEn,
                nameCa: plan.nameCa,
                category: categoryFor(entry.bodyPart),
                source: 'gymgifsdb',
                externalId: entry.id,
                muscle: entry.muscle,
                equipment: entry.equipment,
                instructions: entry.instructionsEs,
                instructionsEn: entry.instructionsEn,
                instructionsCa: plan.instructionsCa,
                mediaUrl,
                mediaType: mediaUrl ? 'GIF' : null
            });

            summary.created++;

            return;
        } catch (error) {

            if (!isDuplicateOn(error, 'name')) {

                throw error;
            }
        }
    }

    throw new Error('ningun nombre libre para el ejercicio');
};

const updateOne = async (entry: CatalogEntry, plan: CatalanPlan, summary: ImportSummary, options: ImportOptions) => {

    const existing = await Exercise.findOne({ externalId: entry.id }).sort({ isDeleted: 1 });

    if (!existing) {

        return false;
    }

    // Un ejercicio que el ADMIN borro se queda borrado
    if (existing.isDeleted) {

        summary.skippedDeleted++;

        return true;
    }

    // Del catalogo solo se refrescan los datos que nadie edita a mano. El nombre, el nombre en ingles y la
    // categoria se fijan al crear: si un ADMIN los corrige, la importacion no los pisa. El catalan se rellena
    // si falta o cambia (el plan ya respeta lo corregido a mano y lo que no cambio)
    const catalanChanged = plan.nameFrom !== null || plan.stepsFrom
        || (plan.nameCa !== null && existing.nameCa !== plan.nameCa) || !sameList(existing.instructionsCa, plan.instructionsCa);
    const changed = existing.muscle !== entry.muscle || existing.equipment !== entry.equipment
        || !sameList(existing.instructions, entry.instructionsEs) || !sameList(existing.instructionsEn, entry.instructionsEn) || catalanChanged;

    if (changed) {

        summary.updated++;

        if (!options.dryRun) {

            existing.muscle = entry.muscle;
            existing.equipment = entry.equipment;
            existing.instructions = entry.instructionsEs;
            existing.instructionsEn = entry.instructionsEn;

            if (plan.nameCa !== null) {

                existing.nameCa = plan.nameCa;
            }

            existing.instructionsCa = plan.instructionsCa;
        }
    } else {
        summary.unchanged++;
    }

    // La imagen solo se sube si falta y nadie la puso a mano
    if (!existing.mediaUrl && !existing.mediaCustom) {

        if (options.dryRun) {

            summary.mediaUploaded++;
        } else {
            try {
                existing.mediaUrl = await copyGif(entry, options);
                existing.mediaType = 'GIF';
                summary.mediaUploaded++;
            } catch (error) {
                summary.failed.push({ id: entry.id, reason: error instanceof Error ? error.message : String(error) });
            }
        }
    }

    if (!options.dryRun && existing.isModified()) {

        await existing.save();
    }

    return true;
};

// Ejercicios del catalogo que ya no estan en el: se marcan como borrados (borrado LOGICO, como hace un ADMIN).
// Solo los de origen gymgifsdb; los manuales no se tocan nunca. Freno de seguridad: si el catalogo viene vacio
// o se fuera a borrar mas de la mitad, no se borra nada y se avisa, porque lo mas probable es un catalogo mal descargado
// `active` son los ejercicios del catalogo que estaban activos ANTES de importar: el freno se mide contra ellos,
// no contra los que esta misma pasada acaba de crear (si no, un catalogo con otros ids no frenaria nada)
const removeMissing = async (entries: CatalogEntry[], active: { _id: Types.ObjectId; externalId?: string | null }[], summary: ImportSummary, options: ImportOptions) => {

    if (entries.length === 0) {

        summary.failed.push({ id: '*', reason: 'el catalogo viene vacio: no se borra ningun ejercicio' });

        return;
    }

    const inCatalog = new Set(entries.map((entry) => entry.id));
    const stale = active.filter((exercise) => !inCatalog.has(String(exercise.externalId)));

    if (stale.length === 0) {

        return;
    }

    if (stale.length > active.length / 2) {

        summary.failed.push({
            id: '*',
            reason: `se iban a borrar ${stale.length} de ${active.length} ejercicios del catalogo (mas de la mitad): no se borra ninguno, revisa que el catalogo se haya descargado bien`
        });

        return;
    }

    if (!options.dryRun) {

        await Exercise.updateMany({ _id: { $in: stale.map((exercise) => exercise._id) }, isDeleted: false }, { isDeleted: true, deletedAt: new Date() });
    }

    summary.removed = stale.length;
};

const isText = (text: string) => text.trim() !== '';

// Paso previo: decide, sin llamadas por ejercicio, que tiene que quedar en catalan y que cadenas hay que traducir.
// Los ejercicios que el ADMIN borro no se tocan, asi que no se traducen. Devuelve los planes y las cadenas unicas
const planCatalan = async (entries: CatalogEntry[], overrides: CatalanOverrides) => {

    const stored = await Exercise.find({ externalId: { $in: entries.map((entry) => entry.id) } })
        .select('externalId isDeleted nameCa instructions instructionsCa').sort({ isDeleted: -1 });
    // Si hay un activo y uno borrado con el mismo id, manda el activo (el orden deja el activo el ultimo)
    const existing = new Map(stored.map((exercise) => [String(exercise.externalId), exercise]));

    const plans = new Map<string, CatalanPlan>();
    const strings = new Set<string>();

    for (const entry of entries) {

        const current = existing.get(entry.id);

        if (current?.isDeleted) {

            continue;
        }

        const override = overrides[entry.id];
        const plan: CatalanPlan = { nameCa: null, instructionsCa: [], nameFrom: null, stepsFrom: false };

        if (override?.name?.trim()) {

            plan.nameCa = override.name.trim();
        } else if (current?.nameCa) {

            plan.nameCa = current.nameCa;
        } else if (isText(entry.nameEs)) {

            plan.nameFrom = entry.nameEs;
            strings.add(entry.nameEs);
        }

        if (override?.instructions) {

            plan.instructionsCa = [...override.instructions];
        } else if (current && sameList(current.instructions, entry.instructionsEs) && current.instructionsCa.length === entry.instructionsEs.length) {

            plan.instructionsCa = [...current.instructionsCa];
        } else if (entry.instructionsEs.length > 0) {

            plan.stepsFrom = true;
            entry.instructionsEs.filter(isText).forEach((line) => strings.add(line));
        }

        plans.set(entry.id, plan);
    }

    return { plans, strings };
};

// Reparte lo traducido en los planes. Lo que no se pudo traducir se queda vacio (nunca español) y se anota en failed
const applyTranslations = (entries: CatalogEntry[], plans: Map<string, CatalanPlan>, translations: Map<string, string>, summary: ImportSummary) => {

    const available = translationAvailable();

    for (const entry of entries) {

        const plan = plans.get(entry.id);

        if (!plan) {

            continue;
        }

        const missing: string[] = [];

        if (plan.nameFrom !== null) {

            const translated = translations.get(plan.nameFrom);

            if (translated) {

                plan.nameCa = translated;
            } else {
                missing.push('nombre');
            }
        }

        if (plan.stepsFrom) {

            const lines = entry.instructionsEs.map((line) => (isText(line) ? translations.get(line) : line));

            if (lines.every((line) => line !== undefined)) {

                plan.instructionsCa = lines as string[];
            } else {
                missing.push('instrucciones');
            }
        }

        plan.nameFrom = null;
        plan.stepsFrom = false;

        // Sin clave de IA no es un error: el aviso ya salio una vez y los ejercicios se muestran en español
        if (missing.length > 0 && available) {

            summary.failed.push({ id: entry.id, reason: `sin traduccion al catalan (${missing.join(' e ')}): se reintenta en la siguiente pasada` });
        }
    }
};

// Importa todo el catalogo. Un ejercicio que falla no para a los demas: queda en summary.failed
export const importCatalog = async (entries: CatalogEntry[], options: ImportOptions): Promise<ImportSummary> => {

    const summary: ImportSummary = { created: 0, updated: 0, unchanged: 0, mediaUploaded: 0, skippedDeleted: 0, removed: 0, translated: 0, toTranslate: 0, failed: [] };

    const counts = new Map<string, number>();

    entries.forEach((entry) => counts.set(entry.nameEs, (counts.get(entry.nameEs) ?? 0) + 1));

    const repeated = new Set([...counts].filter(([, total]) => total > 1).map(([name]) => name));

    // Lo que habia activo antes de tocar nada, para saber despues que ya no esta en el catalogo
    const activeBefore = await Exercise.find({ source: 'gymgifsdb', isDeleted: false, externalId: { $type: 'string' } }).select('externalId');

    // El catalan, antes del bucle: una sola llamada a la IA con las cadenas unicas de TODO el catalogo
    const { plans, strings } = await planCatalan(entries, options.catalanOverrides ?? {});

    if (options.dryRun) {

        summary.toTranslate = strings.size;
    } else if (strings.size > 0) {

        if (!translationAvailable()) {

            Logging.warning('sin HELMCODE_API_KEY: los ejercicios se quedan sin catalán, se mostrarán en español');
        }

        const translations = await translateToCatalan([...strings]);

        summary.translated = translations.size;
        applyTranslations(entries, plans, translations, summary);
    }

    // Una cola sencilla: cada "trabajador" va cogiendo el siguiente ejercicio hasta que no quedan
    let next = 0;

    const worker = async () => {

        while (next < entries.length) {

            const entry = entries[next++];

            try {
                const plan = plans.get(entry.id) ?? { nameCa: null, instructionsCa: [], nameFrom: null, stepsFrom: false };

                if (!(await updateOne(entry, plan, summary, options))) {

                    await createOne(entry, repeated, plan, summary, options);
                }
            } catch (error) {
                summary.failed.push({ id: entry.id, reason: error instanceof Error ? error.message : String(error) });
            }
        }
    };

    await Promise.all(Array.from({ length: Math.max(1, options.concurrency) }, worker));

    try {
        await removeMissing(entries, activeBefore, summary, options);
    } catch (error) {
        summary.failed.push({ id: '*', reason: error instanceof Error ? error.message : String(error) });
    }

    return summary;
};
