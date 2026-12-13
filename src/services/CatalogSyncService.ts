import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../config/config';
import { catalanOverrides } from '../data/catalan-overrides';
import Logging from '../library/Logging';
import { CatalanOverrides, downloadFrom, importCatalog, ImportSummary, loadCatalog } from './ExerciseCatalogService';

// Correcciones a mano del catalan: las de src/data/catalan-overrides.ts, o las del modulo que diga
// CATALOG_OVERRIDES_FILE (pensado para tests y operacion; acepta .ts o .js con un export `catalanOverrides`)
const loadOverrides = async (): Promise<CatalanOverrides> => {

    const file = config.catalog.overridesFile;

    if (!file) {

        return catalanOverrides;
    }

    const loaded = await import(pathToFileURL(path.resolve(file)).href);

    return loaded.catalanOverrides ?? loaded.default?.catalanOverrides ?? loaded.default ?? {};
};

// Importa el catalogo una vez (la usan el comando `npm run import-exercises` y el job del servidor).
// Asume que ya hay conexion con Mongo.
export const runCatalogImport = async ({ dryRun }: { dryRun: boolean }): Promise<ImportSummary> => {

    Logging.info(`${dryRun ? '[dry-run] ' : ''}Importando el catalogo desde ${config.catalog.baseUrl}`);

    const entries = await loadCatalog(config.catalog.baseUrl);

    Logging.info(`El catalogo trae ${entries.length} ejercicios`);

    const summary = await importCatalog(entries, {
        dryRun,
        concurrency: config.catalog.concurrency,
        downloadGif: downloadFrom(config.catalog.baseUrl),
        catalanOverrides: await loadOverrides()
    });

    for (const failure of summary.failed) {

        Logging.warning(`Fallo ${failure.id}: ${failure.reason}`);
    }

    return summary;
};

let running = false;

// Una pasada del job: nunca dos a la vez en este proceso y un error no se propaga
const syncOnce = async () => {

    if (running) {

        Logging.warning('Sincronizacion del catalogo: la pasada anterior sigue en marcha, se salta esta');

        return;
    }

    running = true;

    try {
        const summary = await runCatalogImport({ dryRun: false });

        Logging.info(`Sincronizacion del catalogo terminada: ${JSON.stringify(summary)}`);
    } catch (error) {
        Logging.error(error);
    } finally {
        running = false;
    }
};

// Arranca la sincronizacion periodica si CATALOG_SYNC_HOURS > 0; si no, no hace nada.
// Los timers llevan unref(): no impiden que el proceso se cierre.
export const startCatalogSync = () => {

    const { syncHours, syncStartDelaySeconds } = config.catalog;

    if (!(syncHours > 0)) {

        return;
    }

    Logging.info(`Sincronizacion del catalogo activada: cada ${syncHours} h, primera pasada en ${syncStartDelaySeconds} s`);

    // setTimeout/setInterval no admiten mas de 2^31-1 ms (unas 596 h): se espera por tramos
    const MAX_TIMER_MS = 2_000_000_000;

    const sleep = (ms: number) => new Promise<void>((resolve) => {

        const wait = (left: number) => {

            const step = Math.min(left, MAX_TIMER_MS);

            setTimeout(() => (left > step ? wait(left - step) : resolve()), step).unref();
        };

        wait(ms);
    });

    void (async () => {

        await sleep(syncStartDelaySeconds * 1000);

        // Una pasada detras de otra, con la espera entre medias: nunca se solapan
        while (true) {

            await syncOnce();
            await sleep(syncHours * 3_600_000);
        }
    })();
};
