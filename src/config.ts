// Settings live beside pi's other provider configs so a restart is not needed:
// the file is read once at startup and rewritten by /zenmux-settings.

import {
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { DEFAULT_MAX_AGE_MONTHS } from "./catalog.ts";
import { DEFAULT_ROOT, normalizeRoot, type Surface } from "./providers.ts";

/** Which pi API surface every chat model uses. Both target the same account. */
export type SurfaceChoice = Surface;

export type ZenMuxSettings = {
    /** Root URL; an alternative host or a self-hosted mirror is supported. */
    baseUrl: string;
    /** Chat surface: "responses" (OpenAI) or "messages" (Anthropic). */
    surface: SurfaceChoice;
    quota: {
        /** Footer visibility. /zenmux-quota always works. */
        show: boolean;
        /** How many quota windows the footer shows (1-3). */
        windows: number;
        refreshMinutes: number;
    };
    /** A kind listed here also drops models older than that many months. */
    maxAgeMonths: Record<string, number>;
    /** Fold each family ZenMux still serves to its newest member. */
    mergeFamilies: boolean;
    /** 0 = refresh the catalog on every startup. */
    modelSyncHours: number;
    /** Management key for the quota API; empty falls back to the environment. */
    managementApiKey: string;
};

export const DEFAULT_SETTINGS: ZenMuxSettings = {
    baseUrl: DEFAULT_ROOT,
    surface: "responses",
    quota: { show: true, windows: 2, refreshMinutes: 5 },
    maxAgeMonths: { ...DEFAULT_MAX_AGE_MONTHS },
    mergeFamilies: true,
    modelSyncHours: 6,
    managementApiKey: "",
};

const TILDE = /^~(?=$|[\\/])/;

export function agentDir(): string {
    // pi's own override; the older PI_CONFIG_DIR is kept as a fallback.
    const override =
        process.env.PI_CODING_AGENT_DIR ?? process.env.PI_CONFIG_DIR;
    if (override) return resolve(override.replace(TILDE, homedir()));
    return resolve(homedir(), ".pi", "agent");
}

export function settingsPath(): string {
    return resolve(agentDir(), "zenmux-config.json");
}

function record(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function booleanOr(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

function numberIn(
    value: unknown,
    fallback: number,
    min: number,
    max: number,
): number {
    const parsed =
        typeof value === "number"
            ? value
            : typeof value === "string"
              ? Number(value)
              : NaN;
    return Number.isFinite(parsed)
        ? Math.min(max, Math.max(min, parsed))
        : fallback;
}

export function normalizeSurface(value: unknown): SurfaceChoice {
    return value === "messages" ? "messages" : "responses";
}

/** Every known kind, each either absent (no limit) or a non-negative month count. */
function readMaxAge(
    value: unknown,
    fallback: Record<string, number>,
): Record<string, number> {
    const input = record(value);
    const out: Record<string, number> = {};
    for (const [kind, months] of Object.entries(input)) {
        const parsed = numberIn(months, NaN, 0, 120);
        if (Number.isFinite(parsed)) out[kind] = parsed;
    }
    return Object.keys(out).length > 0 ? out : { ...fallback };
}

export function normalizeSettings(input: unknown): ZenMuxSettings {
    const raw = record(input);
    const quota = record(raw.quota);
    return {
        baseUrl: normalizeRoot(
            typeof raw.baseUrl === "string" ? raw.baseUrl : undefined,
        ),
        surface: normalizeSurface(raw.surface),
        quota: {
            show: booleanOr(quota.show, DEFAULT_SETTINGS.quota.show),
            windows: numberIn(
                quota.windows,
                DEFAULT_SETTINGS.quota.windows,
                1,
                3,
            ),
            refreshMinutes: numberIn(
                quota.refreshMinutes,
                DEFAULT_SETTINGS.quota.refreshMinutes,
                1,
                60,
            ),
        },
        maxAgeMonths: readMaxAge(
            raw.maxAgeMonths,
            DEFAULT_SETTINGS.maxAgeMonths,
        ),
        mergeFamilies: booleanOr(
            raw.mergeFamilies,
            DEFAULT_SETTINGS.mergeFamilies,
        ),
        modelSyncHours: numberIn(
            raw.modelSyncHours,
            DEFAULT_SETTINGS.modelSyncHours,
            0,
            168,
        ),
        managementApiKey:
            typeof raw.managementApiKey === "string"
                ? raw.managementApiKey.trim()
                : DEFAULT_SETTINGS.managementApiKey,
    };
}

export function loadSettings(): ZenMuxSettings {
    const path = settingsPath();
    if (!existsSync(path)) return normalizeSettings(undefined);
    try {
        return normalizeSettings(JSON.parse(readFileSync(path, "utf8")));
    } catch {
        return normalizeSettings(undefined);
    }
}

/** Write through a temporary file so a crash cannot leave a half-written config. */
export function saveSettings(settings: ZenMuxSettings): void {
    const path = settingsPath();
    mkdirSync(dirname(path), { recursive: true });
    const temp = `${path}.tmp`;
    writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
    });
    renameSync(temp, path);
}
