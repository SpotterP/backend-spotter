import { Types } from 'mongoose';
import Exercise, { EXERCISE_CATEGORIES, ExerciseCategory } from '../models/Exercise';
import * as StorageService from './StorageService';

// Importa a Spotter el catalogo publico de ejercicios (repo ExerciseGymGifsDB): nombre e instrucciones en
// español e ingles, y el GIF de cada ejercicio, que se COPIA a nuestro servidor de ficheros: los clientes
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
    failed: { id: string; reason: string }[];
}

export interface ImportOptions {
    dryRun: boolean;
    concurrency: number;
    // Baja el GIF de un ejercicio. En los tests y en el comando es un fetch al catalogo
    downloadGif: (file: string) => Promise<Buffer>;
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

const createOne = async (entry: CatalogEntry, repeated: Set<string>, summary: ImportSummary, options: ImportOptions) => {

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
                category: categoryFor(entry.bodyPart),
                source: 'gymgifsdb',
                externalId: entry.id,
                muscle: entry.muscle,
                equipment: entry.equipment,
                instructions: entry.instructionsEs,
                instructionsEn: entry.instructionsEn,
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

const updateOne = async (entry: CatalogEntry, summary: ImportSummary, options: ImportOptions) => {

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
    // categoria se fijan al crear: si un ADMIN los corrige, la importacion no los pisa
    const changed = existing.muscle !== entry.muscle || existing.equipment !== entry.equipment
        || !sameList(existing.instructions, entry.instructionsEs) || !sameList(existing.instructionsEn, entry.instructionsEn);

    if (changed) {

        summary.updated++;

        if (!options.dryRun) {

            existing.muscle = entry.muscle;
            existing.equipment = entry.equipment;
            existing.instructions = entry.instructionsEs;
            existing.instructionsEn = entry.instructionsEn;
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

// Importa todo el catalogo. Un ejercicio que falla no para a los demas: queda en summary.failed
export const importCatalog = async (entries: CatalogEntry[], options: ImportOptions): Promise<ImportSummary> => {

    const summary: ImportSummary = { created: 0, updated: 0, unchanged: 0, mediaUploaded: 0, skippedDeleted: 0, removed: 0, failed: [] };

    const counts = new Map<string, number>();

    entries.forEach((entry) => counts.set(entry.nameEs, (counts.get(entry.nameEs) ?? 0) + 1));

    const repeated = new Set([...counts].filter(([, total]) => total > 1).map(([name]) => name));

    // Lo que habia activo antes de tocar nada, para saber despues que ya no esta en el catalogo
    const activeBefore = await Exercise.find({ source: 'gymgifsdb', isDeleted: false, externalId: { $type: 'string' } }).select('externalId');

    // Una cola sencilla: cada "trabajador" va cogiendo el siguiente ejercicio hasta que no quedan
    let next = 0;

    const worker = async () => {

        while (next < entries.length) {

            const entry = entries[next++];

            try {
                if (!(await updateOne(entry, summary, options))) {

                    await createOne(entry, repeated, summary, options);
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
