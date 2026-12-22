import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests de /users/me/groups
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

const PASSWORD = 'seminari7-test';
const ROUTE = '/users/me/groups';

let server: TestServer;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

before(async () => {
    server = await startTestServer();
});

after(async () => {
    await server.close();
});

describe('entrenamientos en grupo', () => {
    it('Marta crea un grupo, invita a Ana, Ana acepta y hablan por el chat', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        const created = await call(server.baseUrl, 'POST', ROUTE, marta.token, { name: 'Pierna del sabado' });

        assert.equal(created.status, 201);
        assert.equal(created.body.group.members.length, 1);

        const groupId = created.body.group._id;

        const invited = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, marta.token, { username: ana.user.username });

        assert.equal(invited.status, 201);

        const again = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, marta.token, { username: ana.user.username });

        assert.equal(again.status, 409);

        // Ana ve la invitacion pero aun no puede entrar al grupo
        const anaList = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(anaList.body.invitations.length, 1);
        assert.equal(anaList.body.groups.length, 0);

        const beforeAccept = await call(server.baseUrl, 'GET', `${ROUTE}/${groupId}`, ana.token);

        assert.equal(beforeAccept.status, 404);

        const accepted = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/accept`, ana.token);

        assert.equal(accepted.status, 200);

        const detail = await call(server.baseUrl, 'GET', `${ROUTE}/${groupId}`, ana.token);

        assert.equal(detail.status, 200);
        assert.deepEqual(detail.body.group.members.map((m: Json) => m.name).sort(), ['Ana', 'Marta']);
        assert.equal(detail.body.group.invited.length, 0);

        const sent = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/messages`, ana.token, { text: 'Hola grupo' });

        assert.equal(sent.status, 201);

        const messages = await call(server.baseUrl, 'GET', `${ROUTE}/${groupId}/messages`, marta.token);

        assert.equal(messages.status, 200);
        assert.equal(messages.body.messages.length, 1);
        assert.equal(messages.body.messages[0].text, 'Hola grupo');
        assert.equal(messages.body.messages[0].author.name, 'Ana');
    });

    it('las graficas salen con todos los musculos y todos los miembros', async () => {
        const marta = await createUser('Marta');

        const created = await call(server.baseUrl, 'POST', ROUTE, marta.token, { name: 'Graficas' });
        const stats = await call(server.baseUrl, 'GET', `${ROUTE}/${created.body.group._id}/stats?days=7`, marta.token);

        assert.equal(stats.status, 200);
        assert.equal(stats.body.stats.days, 7);
        assert.ok(stats.body.stats.muscles.length > 0);
        assert.equal(stats.body.stats.members.length, 1);
        assert.equal(stats.body.stats.members[0].name, 'Marta');
        assert.equal(stats.body.stats.members[0].volume, 0);
    });

    it('solo el propietario puede invitar, echar a alguien y borrar el grupo', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');
        const pau = await createUser('Pau');

        const created = await call(server.baseUrl, 'POST', ROUTE, marta.token, { name: 'Solo Marta' });
        const groupId = created.body.group._id;

        await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, marta.token, { username: ana.user.username });
        await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/accept`, ana.token);

        const anaInvites = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, ana.token, { username: pau.user.username });
        const anaDeletes = await call(server.baseUrl, 'DELETE', `${ROUTE}/${groupId}`, ana.token);

        assert.equal(anaInvites.status, 404);
        assert.equal(anaDeletes.status, 404);

        const self = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, marta.token, { username: marta.user.username });
        const leave = await call(server.baseUrl, 'DELETE', `${ROUTE}/${groupId}/members/${marta.user._id}`, marta.token);

        assert.equal(self.status, 422);
        assert.equal(leave.status, 422);

        const removed = await call(server.baseUrl, 'DELETE', `${ROUTE}/${groupId}/members/${ana.user._id}`, marta.token);

        assert.equal(removed.status, 204);

        const anaSees = await call(server.baseUrl, 'GET', `${ROUTE}/${groupId}`, ana.token);

        assert.equal(anaSees.status, 404);

        const deleted = await call(server.baseUrl, 'DELETE', `${ROUTE}/${groupId}`, marta.token);

        assert.equal(deleted.status, 204);

        const gone = await call(server.baseUrl, 'GET', `${ROUTE}/${groupId}`, marta.token);

        assert.equal(gone.status, 404);
    });

    it('rechazar una invitacion, y los casos que fallan', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        const created = await call(server.baseUrl, 'POST', ROUTE, marta.token, { name: 'Rechazos' });
        const groupId = created.body.group._id;

        await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, marta.token, { username: ana.user.username });

        const rejected = await call(server.baseUrl, 'DELETE', `${ROUTE}/${groupId}/invitations`, ana.token);

        assert.equal(rejected.status, 204);

        const anaList = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(anaList.body.invitations.length, 0);

        const late = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/accept`, ana.token);

        assert.equal(late.status, 404);

        const chat = await call(server.baseUrl, 'GET', `${ROUTE}/${groupId}/messages`, ana.token);
        const write = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/messages`, ana.token, { text: 'hola' });

        assert.equal(chat.status, 404);
        assert.equal(write.status, 404);

        const nobody = await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, marta.token, { username: 'no-existe-nadie' });
        const noName = await call(server.baseUrl, 'POST', ROUTE, marta.token, {});
        const badId = await call(server.baseUrl, 'GET', `${ROUTE}/123`, marta.token);
        const noToken = await call(server.baseUrl, 'GET', ROUTE);

        assert.equal(nobody.status, 404);
        assert.equal(noName.status, 422);
        assert.equal(badId.status, 400);
        assert.equal(noToken.status, 401);
    });

    it('el grupo puede tener una rutina del propietario y los miembros la ven', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        // Marta se crea un ejercicio y una rutina con el
        const exercise = await call(server.baseUrl, 'POST', '/users/me/exercises', marta.token, { name: 'Sentadilla de Marta', category: 'LEGS' });
        const workout = await call(server.baseUrl, 'POST', '/users/me/workouts', marta.token, {
            name: 'Pierna A',
            exercises: [{ exercise: exercise.body.exercise._id, sets: 4, reps: 10 }]
        });

        assert.equal(workout.status, 201);

        // Crea el grupo con su rutina
        const created = await call(server.baseUrl, 'POST', ROUTE, marta.token, { name: 'Con rutina', workout: workout.body.workout._id });

        assert.equal(created.status, 201);

        const groupId = created.body.group._id;

        await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/invitations`, marta.token, { username: ana.user.username });
        await call(server.baseUrl, 'POST', `${ROUTE}/${groupId}/accept`, ana.token);

        // Ana (miembro) ve la rutina con sus ejercicios, aunque la rutina no es suya
        const detail = await call(server.baseUrl, 'GET', `${ROUTE}/${groupId}`, ana.token);

        assert.equal(detail.status, 200);
        assert.equal(detail.body.group.workout.name, 'Pierna A');
        assert.equal(detail.body.group.workout.exercises[0].exercise.name, 'Sentadilla de Marta');
        assert.equal(detail.body.group.workout.exercises[0].sets, 4);

        // Ana no puede crear un grupo con la rutina de Marta
        const notMine = await call(server.baseUrl, 'POST', ROUTE, ana.token, { name: 'Robada', workout: workout.body.workout._id });

        assert.equal(notMine.status, 422);
    });
});
