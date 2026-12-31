// Rellena la proteina, los hidratos y las grasas de los alimentos del catalogo que se quedaron sin ellas;
// se ejecuta con npm run migrate-food-macros.
//
// El seed no hace nada si ya hay alimentos, asi que una base antigua se queda con los alimentos de solo
// calorias. Esta migracion es idempotente: rellena solo lo que falta y la segunda vez no cambia nada.

import mongoose from 'mongoose';

import { config } from './config/config';
import Logging from './library/Logging';
import Food from './models/Food';
import { foodsSeed } from './seed-data';
import { backfillFoodMacros, MACRO_FIELDS } from './services/FoodService';

const migrateFoodMacros = async () => {
    await mongoose.connect(config.mongo.url);
    Logging.info(`Conectado a ${config.mongo.url}`);

    const updated = await backfillFoodMacros(foodsSeed);

    if (updated > 0) {
        Logging.info(`Alimentos con sus macros rellenados: ${updated}`);
    } else {
        Logging.info('No habia ningun alimento del catalogo al que rellenar macros');
    }

    // Los que siguen sin macros no estan en el seed: se avisan y no se tocan
    const pending = await Food.collection.find({ $or: MACRO_FIELDS.map((field) => ({ [field]: null })) }, { projection: { name: 1 } }).toArray();

    if (pending.length > 0) {
        Logging.warning(`Hay ${pending.length} alimentos sin macros que no se han tocado (no estan en el seed):`);

        for (const food of pending) {
            Logging.warning(`  ${food.name}`);
        }
    } else {
        Logging.info('Todos los alimentos de la base tienen sus macros');
    }
};

migrateFoodMacros()
    .catch((error) => {
        Logging.error(error);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
