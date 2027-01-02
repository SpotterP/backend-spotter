import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { findMuscleSubpart } from '../src/data/muscles';
import { EXERCISE_CATEGORIES } from '../src/models/Exercise';
import { checkContract, loadDocs } from './contract/helper';
import { countRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la tarjeta #256: guardar los músculos por grupo, parte y subparte (backend).
// Se comprueba por HTTP contra la API real el catálogo jerárquico GET /muscles, el guardado y lectura
// de series anotadas sobre una subparte concreta sin convertirla al grupo genérico, la validación 422,
// la retrocompatibilidad sin muscleSubpart, los enlaces compartidos y la exportación/importación.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
}

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json): Promise<Reply> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const PASSWORD = 'Password123!';

let server: TestServer;
let docs: any;
let martaToken = '';
let otraToken = '';
let curlBicepsId = '';
let pressHombroId = '';
let rutinaBrazoId = '';

const createAndLogin = async (name: string, email: string): Promise<string> => {
    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, {
        name,
        email,
        password: PASSWORD
    });
    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, {
        email,
        password: PASSWORD
    });
    assert.equal(logged.status, 200, `no se pudo iniciar sesión como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body.token as string;
};

const sessionDates = (offsetHours: number) => {
    const start = new Date(Date.UTC(2026, 11, 21, 9 + offsetHours, 0, 0));
    const end = new Date(start.getTime() + 45 * 60 * 1000);
    return { startedAt: start.toISOString(), finishedAt: end.toISOString() };
};

before(async () => {
    server = await startTestServer();
    docs = await loadDocs(server.baseUrl);

    const adminEmail = `admin.musculos.${Date.now()}@example.com`;
    await createAndLogin('Admin', adminEmail);
    await setUserRole(server.mongoUrl, adminEmail, 'ADMIN');
    const adminLogin = await call(server.baseUrl, 'POST', '/auth/login', undefined, {
        email: adminEmail,
        password: PASSWORD
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.token as string;

    const curl = await call(server.baseUrl, 'POST', '/exercises', adminToken, {
        name: 'Curl de bíceps con barra',
        category: 'ARMS'
    });
    assert.equal(curl.status, 201);
    curlBicepsId = curl.body.exercise._id as string;

    const press = await call(server.baseUrl, 'POST', '/exercises', adminToken, {
        name: 'Elevaciones laterales',
        category: 'SHOULDERS'
    });
    assert.equal(press.status, 201);
    pressHombroId = press.body.exercise._id as string;

    martaToken = await createAndLogin('Marta', `marta.musculos.${Date.now()}@example.com`);
    otraToken = await createAndLogin('Otra', `otra.musculos.${Date.now()}@example.com`);

    const workout = await call(server.baseUrl, 'POST', '/users/me/workouts', martaToken, {
        name: 'Brazo y hombro',
        days: ['TUESDAY'],
        exercises: [
            { exercise: curlBicepsId, sets: 3, reps: 10 },
            { exercise: pressHombroId, sets: 3, reps: 12 }
        ]
    });
    assert.equal(workout.status, 201);
    rutinaBrazoId = workout.body.workout._id as string;
});

after(async () => {
    await server?.close();
});

describe('GET /muscles', () => {
    it('sin sesión responde 401', async () => {
        const reply = await call(server.baseUrl, 'GET', '/muscles');

        assert.equal(reply.status, 401, `sin token debería responder 401: ${JSON.stringify(reply.body)}`);
    });

    it('devuelve los 7 grupos musculares con jerarquía coherente, ids únicos y contrato Swagger válido', async () => {
        const reply = await call(server.baseUrl, 'GET', '/muscles', martaToken);

        assert.equal(reply.status, 200, `GET /muscles falló: ${JSON.stringify(reply.body)}`);
        checkContract(docs, 'get', '/muscles', 200, reply.body);

        const groups = reply.body.muscles as Json[];
        assert.equal(groups.length, EXERCISE_CATEGORIES.length);
        assert.deepEqual(
            groups.map((g) => g.id),
            [...EXERCISE_CATEGORIES]
        );

        const partIds = new Set<string>();
        const subpartIds = new Set<string>();

        for (const group of groups) {
            assert.equal(typeof group.name, 'string');
            assert.ok(group.name.length > 0, `el grupo ${group.id} no tiene nombre`);
            assert.ok(Array.isArray(group.parts) && group.parts.length > 0, `el grupo ${group.id} no tiene partes`);

            for (const part of group.parts as Json[]) {
                assert.match(part.id, /^[a-z0-9-]+$/, `el id de parte ${part.id} no es un slug válido`);
                assert.ok(!partIds.has(part.id), `parte duplicada: ${part.id}`);
                partIds.add(part.id);

                assert.equal(typeof part.name, 'string');
                assert.ok(part.name.length > 0);
                assert.equal(part.group, group.id);
                assert.ok(Array.isArray(part.subparts) && part.subparts.length > 0, `la parte ${part.id} no tiene subpartes`);

                for (const subpart of part.subparts as Json[]) {
                    assert.match(subpart.id, /^[a-z0-9-]+$/, `el id de subparte ${subpart.id} no es un slug válido`);
                    assert.ok(!subpartIds.has(subpart.id), `subparte duplicada: ${subpart.id}`);
                    subpartIds.add(subpart.id);

                    assert.equal(typeof subpart.name, 'string');
                    assert.ok(subpart.name.length > 0);
                    assert.equal(subpart.part, part.id, `la subparte ${subpart.id} no apunta a su parte ${part.id}`);
                    assert.equal(subpart.group, group.id, `la subparte ${subpart.id} no apunta a su grupo ${group.id}`);
                }
            }
        }

        // Comprobación directa del buscador del catálogo
        const larga = findMuscleSubpart('braquial-cabeza-larga');
        assert.deepEqual(larga, {
            id: 'braquial-cabeza-larga',
            name: 'Braquial cabeza larga',
            part: 'biceps',
            group: 'ARMS'
        });
        assert.equal(findMuscleSubpart('ARMS'), undefined);
    });

    it('incluye en ARMS las partes bíceps, tríceps y antebrazos con sus componentes y la parte a la que pertenecen', async () => {
        const reply = await call(server.baseUrl, 'GET', '/muscles', martaToken);
        assert.equal(reply.status, 200);

        const arms = (reply.body.muscles as Json[]).find((g) => g.id === 'ARMS');
        assert.ok(arms, 'falta el grupo ARMS');
        assert.equal(arms.name, 'Brazos');

        const biceps = (arms.parts as Json[]).find((p) => p.id === 'biceps');
        assert.ok(biceps, 'falta la parte biceps en ARMS');
        assert.equal(biceps.name, 'Bíceps');
        assert.equal(biceps.group, 'ARMS');

        const esperadasBiceps: Array<[string, string]> = [
            ['braquial-cabeza-larga', 'Braquial cabeza larga'],
            ['braquial-cabeza-corta', 'Braquial cabeza corta'],
            ['braquial-anterior', 'Braquial anterior']
        ];

        for (const [id, name] of esperadasBiceps) {
            const comp = (biceps.subparts as Json[]).find((s) => s.id === id);
            assert.ok(comp, `falta la subparte ${id} en biceps`);
            assert.equal(comp.name, name);
            assert.equal(comp.part, 'biceps');
            assert.equal(comp.group, 'ARMS');
        }

        const triceps = (arms.parts as Json[]).find((p) => p.id === 'triceps');
        assert.ok(triceps, 'falta la parte triceps en ARMS');
        assert.equal(triceps.name, 'Tríceps');
        const tricepsNames = (triceps.subparts as Json[]).map((s) => s.name.toLowerCase());
        assert.ok(tricepsNames.some((n) => n.includes('cabeza larga')), 'falta cabeza larga en tríceps');
        assert.ok(tricepsNames.some((n) => n.includes('cabeza lateral')), 'falta cabeza lateral en tríceps');
        assert.ok(tricepsNames.some((n) => n.includes('cabeza medial')), 'falta cabeza medial en tríceps');
        for (const sub of triceps.subparts as Json[]) {
            assert.equal(sub.part, 'triceps');
            assert.equal(sub.group, 'ARMS');
        }

        const antebrazos = (arms.parts as Json[]).find((p) => p.id === 'antebrazos');
        assert.ok(antebrazos, 'falta la parte antebrazos en ARMS');
        assert.equal(antebrazos.name, 'Antebrazos');
        const antebrazosNames = (antebrazos.subparts as Json[]).map((s) => s.name.toLowerCase());
        assert.ok(antebrazosNames.some((n) => n.includes('flexores')), 'faltan flexores en antebrazos');
        assert.ok(antebrazosNames.some((n) => n.includes('extensores')), 'faltan extensores en antebrazos');
    });

    it('incluye en SHOULDERS las partes deltoides (anterior, lateral y posterior) y manguito rotador', async () => {
        const reply = await call(server.baseUrl, 'GET', '/muscles', martaToken);
        assert.equal(reply.status, 200);

        const shoulders = (reply.body.muscles as Json[]).find((g) => g.id === 'SHOULDERS');
        assert.ok(shoulders, 'falta el grupo SHOULDERS');
        assert.equal(shoulders.name, 'Hombros');

        const deltoides = (shoulders.parts as Json[]).find((p) => p.id === 'deltoides');
        assert.ok(deltoides, 'falta deltoides en SHOULDERS');
        assert.equal(deltoides.name, 'Deltoides');
        const deltoidesNames = (deltoides.subparts as Json[]).map((s) => s.name.toLowerCase());
        assert.ok(deltoidesNames.some((n) => n.includes('deltoides anterior')), 'falta deltoides anterior');
        assert.ok(deltoidesNames.some((n) => n.includes('deltoides lateral')), 'falta deltoides lateral');
        assert.ok(deltoidesNames.some((n) => n.includes('deltoides posterior')), 'falta deltoides posterior');
        for (const sub of deltoides.subparts as Json[]) {
            assert.equal(sub.part, 'deltoides');
            assert.equal(sub.group, 'SHOULDERS');
        }

        const manguito = (shoulders.parts as Json[]).find((p) => p.id === 'manguito-rotador');
        assert.ok(manguito, 'falta manguito-rotador en SHOULDERS');
        assert.equal(manguito.name, 'Manguito rotador');
        assert.ok(Array.isArray(manguito.subparts) && manguito.subparts.length > 0);
    });
});

describe('Series anotadas sobre una subparte muscular (muscleSubpart)', () => {
    it('guarda la serie con la subparte elegida y la devuelve en alta, detalle, listado e historial de rutina', async () => {
        const created = await call(server.baseUrl, 'POST', '/users/me/sessions', martaToken, {
            workout: rutinaBrazoId,
            ...sessionDates(0),
            exercises: [
                {
                    exercise: curlBicepsId,
                    sets: [
                        { reps: 10, weight: 25, muscleSubpart: 'braquial-cabeza-larga' },
                        { reps: 10, weight: 25, muscleSubpart: 'braquial-cabeza-corta' },
                        { reps: 8, weight: 27.5 }
                    ]
                },
                {
                    exercise: pressHombroId,
                    sets: [{ reps: 12, weight: 10, muscleSubpart: 'deltoides-lateral' }]
                }
            ]
        });

        assert.equal(created.status, 201, `falló crear sesión: ${JSON.stringify(created.body)}`);
        checkContract(docs, 'post', '/users/me/sessions', 201, created.body);

        const createdSets = created.body.session.exercises[0].sets as Json[];
        assert.equal(createdSets[0].muscleSubpart, 'braquial-cabeza-larga');
        assert.notEqual(createdSets[0].muscleSubpart, 'ARMS');
        assert.equal(createdSets[1].muscleSubpart, 'braquial-cabeza-corta');
        assert.equal(createdSets[2].muscleSubpart, undefined);
        assert.equal(created.body.session.exercises[1].sets[0].muscleSubpart, 'deltoides-lateral');

        const sessionId = created.body.session._id as string;

        // Detalle por ID
        const detail = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, martaToken);
        assert.equal(detail.status, 200);
        checkContract(docs, 'get', '/users/me/sessions/{sessionId}', 200, detail.body);
        assert.equal(detail.body.session.exercises[0].sets[0].muscleSubpart, 'braquial-cabeza-larga');
        assert.equal(detail.body.session.exercises[0].sets[1].muscleSubpart, 'braquial-cabeza-corta');
        assert.equal(detail.body.session.exercises[0].sets[2].muscleSubpart, undefined);
        assert.equal(detail.body.session.exercises[1].sets[0].muscleSubpart, 'deltoides-lateral');

        // Listado paginado
        const list = await call(server.baseUrl, 'GET', '/users/me/sessions?page=1&limit=10', martaToken);
        assert.equal(list.status, 200);
        checkContract(docs, 'get', '/users/me/sessions', 200, list.body);
        const listed = (list.body.sessions as Json[]).find((s) => s._id === sessionId);
        assert.ok(listed, 'no aparece el entreno en el listado');
        assert.equal(listed.exercises[0].sets[0].muscleSubpart, 'braquial-cabeza-larga');
        assert.equal(listed.exercises[0].sets[1].muscleSubpart, 'braquial-cabeza-corta');
        assert.equal(listed.exercises[0].sets[2].muscleSubpart, undefined);

        // Historial de la rutina
        const history = await call(server.baseUrl, 'GET', `/users/me/workouts/${rutinaBrazoId}/history`, martaToken);
        assert.equal(history.status, 200);
        const fromHistory = (history.body.sessions as Json[]).find((s) => s._id === sessionId);
        assert.ok(fromHistory, 'no aparece el entreno en el historial de la rutina');
        assert.equal(fromHistory.exercises[0].sets[0].muscleSubpart, 'braquial-cabeza-larga');
        assert.equal(fromHistory.exercises[1].sets[0].muscleSubpart, 'deltoides-lateral');
    });

    it('mantiene compatibilidad con entrenamientos antiguos o clientes que no envían muscleSubpart', async () => {
        const created = await call(server.baseUrl, 'POST', '/users/me/sessions', martaToken, {
            ...sessionDates(2),
            exercises: [
                {
                    exercise: curlBicepsId,
                    sets: [
                        { reps: 12, weight: 20 },
                        { reps: 10, weight: 22.5, type: 'FAILURE' }
                    ]
                }
            ]
        });

        assert.equal(created.status, 201);
        const sessionId = created.body.session._id as string;
        assert.equal(created.body.session.exercises[0].sets[0].muscleSubpart, undefined);
        assert.equal(created.body.session.exercises[0].sets[1].muscleSubpart, undefined);

        const detail = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, martaToken);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.session.exercises[0].sets[0].muscleSubpart, undefined);
    });

    it('rechaza con 422 en español una subparte que no existe o un grupo genérico como ARMS', async () => {
        const beforeCount = await countRawDocuments(server.mongoUrl, 'workoutsessions');

        for (const invalidSubpart of ['ARMS', 'biceps', 'subparte-inventada', '', 123]) {
            const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', martaToken, {
                ...sessionDates(4),
                exercises: [
                    {
                        exercise: curlBicepsId,
                        sets: [{ reps: 10, weight: 20, muscleSubpart: invalidSubpart }]
                    }
                ]
            });

            assert.equal(reply.status, 422, `el valor ${String(invalidSubpart)} debería responder 422: ${JSON.stringify(reply.body)}`);
            assert.match(String(reply.body?.message ?? ''), /subparte muscular|catálogo de músculos/i);
        }

        const afterCount = await countRawDocuments(server.mongoUrl, 'workoutsessions');
        assert.equal(afterCount, beforeCount, 'ningún entrenamiento inválido debió guardarse');
    });

    it('conserva muscleSubpart al exportar e importar, no lo expone en enlaces públicos y valida al importar', async () => {
        const created = await call(server.baseUrl, 'POST', '/users/me/sessions', martaToken, {
            ...sessionDates(6),
            exercises: [
                {
                    exercise: curlBicepsId,
                    sets: [{ reps: 8, weight: 30, muscleSubpart: 'braquial-cabeza-larga' }]
                }
            ]
        });
        assert.equal(created.status, 201);
        const sessionId = created.body.session._id as string;

        // Enlace público compartido: no expone muscleSubpart
        const shared = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/share`, martaToken);
        assert.equal(shared.status, 201);
        const pub = await call(server.baseUrl, 'GET', `/shared/sessions/${shared.body.token}`);
        assert.equal(pub.status, 200);
        assert.deepEqual(pub.body.session.exercises[0].sets[0], { reps: 8, weight: 30 });
        assert.equal(pub.body.session.exercises[0].sets[0].muscleSubpart, undefined);

        // Exportación de Marta
        const exported = await call(server.baseUrl, 'GET', '/users/me/export', martaToken);
        assert.equal(exported.status, 200);
        const expSession = (exported.body.sessions as Json[]).find((s) => s._id === sessionId);
        assert.ok(expSession, 'falta el entrenamiento en la exportación');
        assert.equal(expSession.exercises[0].sets[0].muscleSubpart, 'braquial-cabeza-larga');

        // Importación en la cuenta de Otra conserva muscleSubpart
        const imported = await call(server.baseUrl, 'POST', '/users/me/import', otraToken, {
            routines: [],
            sessions: [expSession]
        });
        assert.equal(imported.status, 200, `falló importar sesión: ${JSON.stringify(imported.body)}`);
        assert.equal(imported.body.sessions, 1);

        const otraList = await call(server.baseUrl, 'GET', '/users/me/sessions?page=1&limit=10', otraToken);
        assert.equal(otraList.status, 200);
        assert.equal(otraList.body.sessions[0].exercises[0].sets[0].muscleSubpart, 'braquial-cabeza-larga');

        // Importar con un grupo genérico como ARMS responde 422
        const badImport = await call(server.baseUrl, 'POST', '/users/me/import', otraToken, {
            routines: [],
            sessions: [
                {
                    ...sessionDates(8),
                    exercises: [
                        {
                            exercise: curlBicepsId,
                            sets: [{ reps: 8, weight: 30, muscleSubpart: 'ARMS' }]
                        }
                    ]
                }
            ]
        });
        assert.equal(badImport.status, 422);
        assert.match(String(badImport.body?.message ?? ''), /subparte muscular|catálogo de músculos/i);
    });
});
