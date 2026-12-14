// ZenMux is one provider id and one key, so the account is whichever entry
// pi's auth.json holds for it. The lockfile discipline is pi's own: a read-modify-
// write of the whole store, retries inside a deadline, 0600, two-space JSON.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import lockfile from "proper-lockfile";
import { agentDir } from "./config.ts";
import { asObject, asString, type JsonObject, type JsonValue } from "./json.ts";
import { ENV_KEYS, PROVIDER_ID } from "./providers.ts";

export type Account = { provider: string; access: string };

const STALE_MS = 30_000;
const MAX_EPERM_RETRIES = 5;

export function authPath(): string {
    return resolve(agentDir(), "auth.json");
}

function readStore(): JsonObject {
    const path = authPath();
    if (!existsSync(path)) return {};
    try {
        return asObject(JSON.parse(readFileSync(path, "utf8"))) ?? {};
    } catch {
        return {};
    }
}

/** api_key entries keep the secret in key; oauth entries keep it in access. */
function keyOf(entry: JsonValue): string | undefined {
    const record = asObject(entry);
    return asString(record?.key) ?? asString(record?.access);
}

export function readAccount(): Account | undefined {
    const store = readStore();
    const access = keyOf(store[PROVIDER_ID]);
    return access === undefined ? undefined : { provider: PROVIDER_ID, access };
}

/** The credential the provider uses: auth.json first, then the environment. */
export function agentKey(
    env: NodeJS.ProcessEnv = process.env,
): string | undefined {
    const account = readAccount();
    if (account) return account.access;
    for (const name of ENV_KEYS) {
        const value = env[name]?.trim();
        if (value) return value;
    }
    return undefined;
}

/**
 * Quota reads the Management API, which a normal model key cannot answer for.
 * The dedicated key is set in /zenmux-settings, or carried by its own variable.
 */
export function managementKey(
    configured?: string,
    env: NodeJS.ProcessEnv = process.env,
): string | undefined {
    return (
        configured?.trim() || env.ZENMUX_MANAGEMENT_API_KEY?.trim() || undefined
    );
}

/** Adopt a configured environment key into auth.json so /login and env agree. */
export async function adoptAccountEnv(
    env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
    if (readAccount()) return;
    let key: string | undefined;
    for (const name of ["ZENMUX_API_KEY", ...ENV_KEYS]) {
        const value = env[name]?.trim();
        if (value) {
            key = value;
            break;
        }
    }
    if (key) await writeAccount(key);
}

/** A ZenMux key does not expire, so the credential is a plain api_key entry. */
export async function writeAccount(access: string): Promise<void> {
    await withAuthLock((store) => {
        store[PROVIDER_ID] = { type: "api_key", key: access };
    });
}

async function withAuthLock<T>(fn: (store: JsonObject) => T): Promise<T> {
    const path = authPath();
    mkdirSync(dirname(path), { recursive: true });
    if (!existsSync(path))
        writeFileSync(path, "{}", { encoding: "utf8", mode: 0o600 });
    const release = await acquire(path);
    try {
        const store = readStore();
        const next = fn(store);
        writeFileSync(path, `${JSON.stringify(store, null, 2)}\n`, {
            encoding: "utf8",
            mode: 0o600,
        });
        return next;
    } finally {
        await release();
    }
}

async function acquire(path: string): Promise<() => Promise<void>> {
    const deadline = Date.now() + STALE_MS;
    let epermRetries = 0;
    for (;;) {
        try {
            return await lockfile.lock(path, { retries: 0, stale: STALE_MS });
        } catch (error) {
            const code = (error as { code?: string }).code;
            const retryable =
                code === "ELOCKED" ||
                (code === "EPERM" && process.platform === "win32");
            const remaining = deadline - Date.now();
            if (!retryable || remaining <= 0) throw error;
            if (code === "EPERM" && ++epermRetries > MAX_EPERM_RETRIES)
                throw error;
        }
    }
}
