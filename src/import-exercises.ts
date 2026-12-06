// Importa el catalogo de ejercicios (nombres en español e ingles, instrucciones y GIF) a Mongo y a nuestro
// servidor de ficheros. Se ejecuta con `npm run import-exercises`; con `--dry-run` solo cuenta lo que haria.

import mongoose from 'mongoose';
import { config } from './config/config';
import Logging from './library/Logging';
import { downloadFrom, importCatalog, loadCatalog } from './services/ExerciseCatalogService';

const run = async () => {

    const dryRun = process.argv.includes('--dry-run');

    await mongoose.connect(config.mongo.url);

    Logging.info(`${dryRun ? '[dry-run] ' : ''}Importando el catalogo desde ${config.catalog.baseUrl}`);

    const entries = await loadCatalog(config.catalog.baseUrl);

    Logging.info(`El catalogo trae ${entries.length} ejercicios`);

    const summary = await importCatalog(entries, {
        dryRun,
        concurrency: config.catalog.concurrency,
        downloadGif: downloadFrom(config.catalog.baseUrl)
    });

    for (const failure of summary.failed) {

        Logging.warning(`Fallo ${failure.id}: ${failure.reason}`);
    }

    // Linea fija y facil de leer por otros programas (el cron, los tests)
    process.stdout.write(`Resumen: ${JSON.stringify(summary)}\n`);

    await mongoose.disconnect();

    // Con algun fallo el comando termina con error, para que el cron lo avise; el resto ya esta importado
    process.exitCode = summary.failed.length > 0 ? 1 : 0;
};

run().catch(async (error) => {

    Logging.error(error);

    await mongoose.disconnect().catch(() => undefined);

    process.exit(1);
});
