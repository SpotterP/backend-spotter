import { createPublicKey, JsonWebKey, KeyObject } from 'node:crypto';

import jwt from 'jsonwebtoken';

// Comprueba los access tokens que emite Keycloak. Keycloak los firma con su clave privada (RS256) y publica
// las claves publicas en <issuer>/protocol/openid-connect/certs: con ellas se verifica la firma sin
// preguntarle nada por cada token.

export class KeycloakUnavailableError extends Error {}

export interface KeycloakClaims {
    typ?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    realm_access?: { roles?: string[] };
}

const MAX_AGE_MS = 10 * 60 * 1000;
const MIN_INTERVAL_MS = 30 * 1000;

const keys = new Map<string, KeyObject>();
let downloadedAt = 0;

const downloadKeys = async (issuer: string) => {
    let body: { keys?: (JsonWebKey & { kid?: string; use?: string })[] };

    try {
        const response = await fetch(`${issuer}/protocol/openid-connect/certs`, { signal: AbortSignal.timeout(5000) });

        if (!response.ok) {
            throw new Error(`respuesta ${response.status}`);
        }

        body = (await response.json()) as typeof body;
    } catch (error) {
        throw new KeycloakUnavailableError(`No se pueden leer las claves de Keycloak: ${(error as Error).message}`);
    }

    keys.clear();
    downloadedAt = Date.now();

    for (const key of body.keys ?? []) {
        if (key.kid && key.use === 'sig') {
            keys.set(key.kid, createPublicKey({ key, format: 'jwk' }));
        }
    }
};

const keyId = (token: string) => {
    try {
        return jwt.decode(token, { complete: true })?.header.kid;
    } catch {
        return undefined;
    }
};

export const verifyKeycloakToken = async (token: string, issuer: string, clientId: string): Promise<KeycloakClaims | null> => {
    const kid = keyId(token);

    if (!kid) {
        return null;
    }

    const age = Date.now() - downloadedAt;

    if (age > MAX_AGE_MS || (!keys.has(kid) && age > MIN_INTERVAL_MS)) {
        await downloadKeys(issuer);
    }

    const key = keys.get(kid);

    if (!key) {
        return null;
    }

    try {
        const claims = jwt.verify(token, key, { algorithms: ['RS256'], issuer, audience: clientId }) as KeycloakClaims;

        return claims.typ === 'Bearer' && claims.exp ? claims : null;
    } catch {
        return null;
    }
};
