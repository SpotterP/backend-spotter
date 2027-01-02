import assert from 'node:assert/strict';

import Ajv from 'ajv';

// Ayudas para los tests de contrato: comprobar que lo que responde la API es lo que dice Swagger.

// strict: false porque Swagger usa palabras que Ajv no conoce, como "example"
const ajv = new Ajv({ strict: false, validateFormats: false });

// Descarga la documentacion que sirve la propia API en /api-docs
export const loadDocs = async (baseUrl: string) => {
    const response = await fetch(`${baseUrl}/api-docs/swagger-ui-init.js`);
    const script = await response.text();
    const match = script.match(/options = (\{[\s\S]*?\});\s*\n\s*url = options/);

    assert.ok(match, 'No se encontro la documentacion en swagger-ui-init.js');

    return JSON.parse(match[1]).swaggerDoc;
};

// Falla si la respuesta no coincide con la documentacion.
// Ejemplo: checkContract(docs, 'post', '/auth/login', 200, body)
export const checkContract = (docs: any, method: string, path: string, status: number, body: unknown) => {
    let documented = docs.paths[path]?.[method]?.responses[status];
    assert.ok(documented, `${method} ${path} no documenta el codigo ${status}`);

    // Algunas respuestas apuntan a otra parte del documento: '#/components/responses/LoginOk'
    if (documented.$ref) {
        const name = documented.$ref.split('/').pop();
        documented = docs.components.responses[name];
    }

    const schema = documented.content?.['application/json']?.schema;
    assert.ok(schema, `${method} ${path} no documenta la respuesta ${status}`);

    const valid = ajv.validate({ ...schema, components: docs.components }, body);
    assert.ok(valid, `${method} ${path} ${status} no cumple el contrato: ${ajv.errorsText()}`);
};
