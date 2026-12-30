import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

const projectRoot = path.resolve(__dirname, '..');

const runRunner = (args: string[], extraEnv: Record<string, string> = {}) =>
    new Promise<{ code: number | null; output: string; durationMs: number }>((resolve) => {
        const startedAt = Date.now();
        const env: Record<string, string | undefined> = { ...process.env, ...extraEnv };
        // Evita que Node herede el contexto interno del test padre al lanzar el runner aparte
        delete env.NODE_TEST_CONTEXT;
        const child = spawn(process.execPath, ['--import', 'tsx', path.join('test', 'helper', 'run-tests.ts'), ...args], {
            cwd: projectRoot,
            env,
            stdio: ['ignore', 'pipe', 'pipe']
        });

        let output = '';
        child.stdout?.on('data', (chunk) => (output += String(chunk)));
        child.stderr?.on('data', (chunk) => (output += String(chunk)));
        child.once('close', (code) => resolve({ code, output, durationMs: Date.now() - startedAt }));
    });

describe('suite offline sin red ni claves externas', () => {
    let server: TestServer;
    let token: string;

    before(async () => {
        // Aunque el proceso padre tuviera claves reales, startTestServer las neutraliza por defecto
        const prevHelm = process.env.HELMCODE_API_KEY;
        const prevKeycloak = process.env.KEYCLOAK_URL;
        const prevStrava = process.env.STRAVA_CLIENT_ID;
        process.env.HELMCODE_API_KEY = 'clave-que-no-debe-usarse';
        process.env.KEYCLOAK_URL = 'https://keycloak.invalid';
        process.env.STRAVA_CLIENT_ID = 'strava-id-que-no-debe-usarse';

        try {
            server = await startTestServer();
        } finally {
            if (prevHelm === undefined) delete process.env.HELMCODE_API_KEY;
            else process.env.HELMCODE_API_KEY = prevHelm;
            if (prevKeycloak === undefined) delete process.env.KEYCLOAK_URL;
            else process.env.KEYCLOAK_URL = prevKeycloak;
            if (prevStrava === undefined) delete process.env.STRAVA_CLIENT_ID;
            else process.env.STRAVA_CLIENT_ID = prevStrava;
        }

        const reg = await fetch(`${server.baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Marta Offline', email: 'marta.offline@example.com', password: 'Password123!' })
        });
        assert.equal(reg.status, 201);
        const login = await fetch(`${server.baseUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'marta.offline@example.com', password: 'Password123!' })
        });
        assert.equal(login.status, 200);
        const data = (await login.json()) as { token?: string };
        token = data.token ?? '';
        assert.ok(token, 'login debia devolver token');
    });

    after(async () => {
        await server?.close();
    });

    it('neutraliza proveedores externos (IA, Keycloak y Strava) sin salir a red', async () => {
        const strava = await fetch(`${server.baseUrl}/users/me/strava`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        assert.equal(strava.status, 200);
        const stravaBody = (await strava.json()) as { configured: boolean };
        assert.equal(stravaBody.configured, false);

        const keycloak = await fetch(`${server.baseUrl}/auth/keycloak`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accessToken: 'token-falso' })
        });
        assert.equal(keycloak.status, 503);

        const ai = await fetch(`${server.baseUrl}/users/me/meals/estimate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ description: '200 g de pollo con arroz' })
        });
        assert.equal(ai.status, 503);
    });

    it('el runner informa que fichero sigue esperando y corta por timeout duro si uno se cuelga', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spotter-runner-'));
        const hangingFile = path.join(tmpDir, 'hung-network.test.ts');
        fs.writeFileSync(
            hangingFile,
            "import { it } from 'node:test';\nit('se queda esperando red', async () => { await new Promise((resolve) => setTimeout(resolve, 60_000)); });\n"
        );

        try {
            const result = await runRunner([hangingFile], {
                TEST_HEARTBEAT_MS: '250',
                TEST_FILE_TIMEOUT_MS: '1200'
            });

            assert.notEqual(result.code, 0);
            assert.ok(result.durationMs < 10_000, `debia cortarse rapido, tardo ${result.durationMs}ms`);
            assert.match(result.output, /sigue vivo/);
            assert.match(result.output, /hung-network\.test\.ts/);
            assert.match(result.output, /TIMEOUT/);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });
});
