import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkContract } from './helper';

// Comprueba que checkContract avisa cuando una respuesta no es como dice la documentacion.
// Usa una documentacion inventada, asi no hace falta arrancar la API.

const docs = {
    paths: {
        '/exercises': {
            get: {
                responses: {
                    200: {
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    required: ['name'],
                                    properties: { name: { type: 'string' } }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
};

describe('checkContract', () => {
    it('acepta una respuesta correcta', () => {
        checkContract(docs, 'get', '/exercises', 200, { name: 'Sentadilla' });
    });

    it('falla si un dato es de otro tipo', () => {
        assert.throws(() => checkContract(docs, 'get', '/exercises', 200, { name: 5 }), /name must be string/);
    });

    it('falla si falta un dato', () => {
        assert.throws(() => checkContract(docs, 'get', '/exercises', 200, {}), /must have required property 'name'/);
    });

    it('falla si el codigo no esta documentado', () => {
        assert.throws(() => checkContract(docs, 'get', '/exercises', 418, {}), /no documenta el codigo 418/);
    });
});
