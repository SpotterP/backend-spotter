import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

import { OFFLINE_PROVIDER_ENV } from './server';

// Lanza la suite de tests del backend con aislamiento de red/claves, timeout duro por fichero
// y señal periódica de progreso para saber qué fichero sigue activo si tarda más de lo normal.

interface FileResult {
    file: string;
    ok: boolean;
    timedOut: boolean;
    durationMs: number;
    output: string;
}

const projectRoot = path.resolve(__dirname, '..', '..');

const positiveInt = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const concurrency = positiveInt(process.env.TEST_CONCURRENCY, 4);
const fileTimeoutMs = positiveInt(process.env.TEST_FILE_TIMEOUT_MS, 120_000);
const heartbeatMs = positiveInt(process.env.TEST_HEARTBEAT_MS, 20_000);

const discoverTestFiles = () => {
    const testDir = path.join(projectRoot, 'test');
    return fs
        .readdirSync(testDir)
        .filter((name) => name.endsWith('.test.ts'))
        .sort()
        .map((name) => path.join('test', name));
};

const formatSeconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

const runFile = (file: string): Promise<FileResult> =>
    new Promise((resolve) => {
        const startedAt = Date.now();
        let output = '';
        let timedOut = false;
        let finished = false;

        const child = spawn(
            process.execPath,
            ['--import', 'tsx', '--test', `--test-timeout=${fileTimeoutMs}`, file],
            {
                cwd: projectRoot,
                env: {
                    ...process.env,
                    ...OFFLINE_PROVIDER_ENV
                },
                stdio: ['ignore', 'pipe', 'pipe']
            }
        );

        child.stdout?.on('data', (chunk) => {
            output += String(chunk);
        });
        child.stderr?.on('data', (chunk) => {
            output += String(chunk);
        });

        // Timeout duro de respaldo: si un fichero queda esperando red o un hijo bloqueado, se corta
        const hardTimer = setTimeout(() => {
            if (finished) return;
            timedOut = true;
            child.kill('SIGTERM');
            const killTimer = setTimeout(() => {
                if (!finished) child.kill('SIGKILL');
            }, 2_000);
            killTimer.unref();
        }, fileTimeoutMs);
        hardTimer.unref();

        child.once('close', (code) => {
            finished = true;
            clearTimeout(hardTimer);
            resolve({
                file,
                ok: !timedOut && code === 0,
                timedOut,
                durationMs: Date.now() - startedAt,
                output
            });
        });
    });

const main = async () => {
    const cliArgs = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
    const files = cliArgs.length > 0 ? cliArgs : discoverTestFiles();

    if (files.length === 0) {
        console.error('No se encontraron ficheros de test.');
        process.exit(1);
    }

    const total = files.length;
    const queue = [...files];
    const active = new Map<string, number>();
    const results: FileResult[] = [];
    let lastProgressAt = Date.now();

    // Si pasa tiempo sin completarse ningún fichero, avisa que el proceso sigue vivo y dice cuáles esperan
    const heartbeat = setInterval(() => {
        if (active.size === 0) return;
        const now = Date.now();
        if (now - lastProgressAt < heartbeatMs) return;

        const running = [...active.entries()]
            .map(([file, since]) => `${file} (${Math.floor((now - since) / 1000)}s)`)
            .join(', ');
        console.error(`[test-runner] sigue vivo (${results.length}/${total} terminados); en ejecucion: ${running}`);
    }, Math.min(heartbeatMs, 5_000));
    heartbeat.unref();

    const worker = async () => {
        while (queue.length > 0) {
            const file = queue.shift();
            if (!file) break;

            active.set(file, Date.now());
            const result = await runFile(file);
            active.delete(file);
            results.push(result);
            lastProgressAt = Date.now();

            if (result.ok) {
                console.log(`PASS ${result.file} (${formatSeconds(result.durationMs)})`);
            } else if (result.timedOut) {
                console.error(`TIMEOUT ${result.file} (supero ${formatSeconds(fileTimeoutMs)})`);
                if (result.output.trim()) {
                    console.error(result.output.trim());
                }
            } else {
                console.error(`FAIL ${result.file} (${formatSeconds(result.durationMs)})`);
                if (result.output.trim()) {
                    console.error(result.output.trim());
                }
            }
        }
    };

    const startedSuite = Date.now();
    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
    clearInterval(heartbeat);

    const failed = results.filter((r) => !r.ok);
    const passed = results.length - failed.length;
    console.log(`\nResumen: ${passed}/${total} ficheros en verde (${formatSeconds(Date.now() - startedSuite)})`);

    if (failed.length > 0) {
        console.error('Ficheros con fallo:');
        for (const item of failed) {
            console.error(`  - ${item.file}${item.timedOut ? ' (TIMEOUT)' : ''}`);
        }
        process.exit(1);
    }
};

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
