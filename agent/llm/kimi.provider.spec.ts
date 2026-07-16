import { test, expect } from '../../fixtures';
import { KimiProvider } from './kimi.provider';

function setKimiEnv(values: { baseURL?: string; authToken?: string; model?: string }) {
    const originals = {
        baseURL: process.env.ANTHROPIC_BASE_URL_KIMI,
        authToken: process.env.ANTHROPIC_AUTH_TOKEN_KIMI,
        model: process.env.ANTHROPIC_MODEL_KIMI,
    };
    if (values.baseURL !== undefined) process.env.ANTHROPIC_BASE_URL_KIMI = values.baseURL;
    if (values.authToken !== undefined) process.env.ANTHROPIC_AUTH_TOKEN_KIMI = values.authToken;
    if (values.model !== undefined) process.env.ANTHROPIC_MODEL_KIMI = values.model;
    return originals;
}

function restoreKimiEnv(originals: { baseURL?: string; authToken?: string; model?: string }) {
    for (const [key, value] of Object.entries(originals)) {
        const envKey = `ANTHROPIC_${key === 'baseURL' ? 'BASE_URL' : key === 'authToken' ? 'AUTH_TOKEN' : 'MODEL'}_KIMI`;
        if (value === undefined) {
            delete process.env[envKey];
        } else {
            process.env[envKey] = value;
        }
    }
}

test('KimiProvider constructor reads config from environment', () => {
    const originals = setKimiEnv({ baseURL: 'https://api.kimi.com/coding/', authToken: 'env-token', model: 'kimi-k2.5' });
    try {
        const provider = new KimiProvider();
        expect(provider).toBeDefined();
    } finally {
        restoreKimiEnv(originals);
    }
});

test('KimiProvider constructor accepts explicit options', () => {
    const originals = setKimiEnv({ baseURL: undefined, authToken: undefined, model: undefined });
    try {
        const provider = new KimiProvider({
            apiKey: 'opt-token',
            baseURL: 'https://api.kimi.com/coding/',
            model: 'kimi-test',
        });
        expect(provider).toBeDefined();
    } finally {
        restoreKimiEnv(originals);
    }
});

test('KimiProvider constructor throws when no auth token available', () => {
    const originals = setKimiEnv({ baseURL: undefined, authToken: undefined, model: undefined });
    try {
        process.env.ANTHROPIC_AUTH_TOKEN_KIMI = '';
        expect(() => new KimiProvider()).toThrow(/未找到 Kimi Auth Token/);
    } finally {
        restoreKimiEnv(originals);
    }
});
