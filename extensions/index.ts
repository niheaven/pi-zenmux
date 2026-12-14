import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RefreshModelsContext } from "@earendil-works/pi-ai";
import { openAIResponsesApi } from "@earendil-works/pi-ai/compat";
import type {
    ExtensionAPI,
    ExtensionContext,
    ProviderModelConfig,
} from "@earendil-works/pi-coding-agent";
import {
    adoptAccountEnv,
    agentKey,
    managementKey,
    readAccount,
} from "../src/account.ts";
import { createZenMuxOAuth } from "../src/auth.ts";
import type { CatalogEntry } from "../src/catalog.ts";
import {
    agentDir,
    loadSettings,
    saveSettings,
    type ZenMuxSettings,
} from "../src/config.ts";
import { fetchCatalog } from "../src/fetch.ts";
import { asNumber, asObject, asString, type JsonValue } from "../src/json.ts";
import { buildModels, type ZenMuxEntry } from "../src/models.ts";
import { showPanel } from "../src/panel.ts";
import {
    DEFAULT_ROOT,
    PROVIDER_ID,
    PROVIDER_NAME,
    ROOT_ENV,
    responsesBase,
} from "../src/providers.ts";
import { fetchQuota, type QuotaReport } from "../src/quota.ts";
import { quotaTitle, reportRows, statusText } from "../src/quota-format.ts";
import { settingsMenu } from "../src/settings.ts";
import { lastResponse, tokenRows } from "../src/tokens.ts";

const STATUS_KEY = "zenmux-quota";
/** A failed probe is retried soon; a successful one is cached for the refresh TTL. */
const QUOTA_RETRY_TTL_MS = 10_000;
/** Re-applies the footer while a session is open; the fetch itself respects the TTL. */
const QUOTA_TICK_MS = 60_000;
const MISSING_MANAGEMENT =
    "Quota needs a ZenMux Management API key. Create one in the ZenMux console under Management, then set ZENMUX_MANAGEMENT_API_KEY.";

type QuotaResult = { report: QuotaReport; management: boolean };

/**
 * pi's catalog store keeps the models it was given. Only the ids are reused: the
 * metadata is rebuilt from the current list, so a corrected price takes effect
 * without waiting for a network refresh.
 */
function readStoredIds(provider: string): {
    entries: CatalogEntry[];
    at: number;
} {
    try {
        const store = JSON.parse(
            readFileSync(resolve(agentDir(), "models-store.json"), "utf8"),
        ) as JsonValue;
        const entry = asObject(asObject(store)?.[provider]);
        const models = entry?.models;
        if (!Array.isArray(models)) return { entries: [], at: 0 };
        const entries: CatalogEntry[] = [];
        for (const model of models) {
            const record = asObject(model);
            const id = asString(record?.id);
            const owner = asString(record?.provider);
            if (!id || (owner !== undefined && owner !== provider)) continue;
            entries.push({ id, display_name: asString(record?.name) });
        }
        const checkedAt = asNumber(entry?.checkedAt);
        return {
            entries,
            at: entries.length > 0 && checkedAt !== undefined ? checkedAt : 0,
        };
    } catch {
        return { entries: [], at: 0 };
    }
}

export default async function register(pi: ExtensionAPI): Promise<void> {
    const settings: ZenMuxSettings = loadSettings();
    const envRoot = process.env[ROOT_ENV]?.trim();
    if (envRoot && settings.baseUrl === DEFAULT_ROOT)
        settings.baseUrl = envRoot;

    const responsesApi = openAIResponsesApi();

    type CatalogState = {
        entries: ZenMuxEntry[];
        models: ProviderModelConfig[];
        at: number;
        persisted: boolean;
    };
    const state: CatalogState = {
        entries: [],
        models: [],
        at: 0,
        persisted: false,
    };

    function rebuild(): ProviderModelConfig[] {
        state.models = buildModels(state.entries, {
            surface: settings.surface,
            root: settings.baseUrl,
            maxAgeMonths: settings.maxAgeMonths,
            mergeFamilies: settings.mergeFamilies,
        });
        return state.models;
    }

    await adoptAccountEnv();
    readAccount();

    // Seeded from the store, so a cold start lists models before any network call.
    const seeded = readStoredIds(PROVIDER_ID);
    if (seeded.entries.length > 0) {
        state.entries = seeded.entries;
        state.at = seeded.at;
        state.persisted = true;
        rebuild();
    }
    if (state.models.length === 0) {
        const key = agentKey();
        if (key) {
            try {
                state.entries = await fetchCatalog({
                    root: settings.baseUrl,
                    apiKey: key,
                });
                state.at = Date.now();
                rebuild();
            } catch {
                // Keep an empty catalog; the next refresh can retry.
            }
        }
    }

    function catalogFresh(): boolean {
        const syncHours = settings.modelSyncHours;
        return (
            syncHours > 0 &&
            state.models.length > 0 &&
            state.at > 0 &&
            Date.now() - state.at < syncHours * 3_600_000
        );
    }

    /**
     * pi stores the catalog it is handed. `provider` is stamped on each entry so a
     * shared store can tell providers apart; `ModelsStoreEntry` types the array as
     * `AnyModel[]`, which drops the marker, so the publication is handed over as
     * the shape pi's own writers produce.
     */
    async function persistCatalog(context: {
        publish(publication: unknown): Promise<boolean>;
    }): Promise<boolean> {
        try {
            return await context.publish({
                persist: {
                    models: state.models.map((model) => ({
                        ...model,
                        provider: PROVIDER_ID,
                    })),
                    checkedAt: state.at,
                },
            });
        } catch {
            return false;
        }
    }

    async function refreshCatalog(
        context: RefreshModelsContext,
    ): Promise<ProviderModelConfig[]> {
        if (!state.persisted && state.models.length > 0)
            state.persisted = await persistCatalog(context);
        const apiKey = agentKey();
        if (!apiKey || !context.allowNetwork) return state.models;
        if (!context.force && catalogFresh()) return state.models;
        try {
            state.entries = await fetchCatalog({
                root: settings.baseUrl,
                apiKey,
                signal: context.signal,
            });
            state.at = Date.now();
            rebuild();
            state.persisted = await persistCatalog(context);
            return state.models;
        } catch {
            // Keep the last known catalog instead of wiping it on a network blip.
            return state.models;
        }
    }

    pi.registerProvider(PROVIDER_ID, {
        name: PROVIDER_NAME,
        baseUrl: responsesBase(settings.baseUrl),
        api: "openai-responses",
        apiKey: process.env.ZENMUX_API_KEY?.trim()
            ? "$ZENMUX_API_KEY"
            : undefined,
        oauth: createZenMuxOAuth(() => settings.baseUrl),
        models: state.models,
        streamSimple: (model, context, options) =>
            responsesApi.streamSimple(model, context, options),
        refreshModels: (context) => refreshCatalog(context),
    });

    // ── Quota ────────────────────────────────────────────────────────────
    const quotaCache = {
        at: 0,
        ttl: 0,
        report: undefined as QuotaReport | undefined,
        management: true,
    };
    let quotaInFlight: Promise<QuotaResult> | undefined;

    async function getQuota(force = false): Promise<QuotaResult> {
        if (
            !force &&
            quotaCache.report &&
            Date.now() - quotaCache.at < quotaCache.ttl
        )
            return {
                report: quotaCache.report,
                management: quotaCache.management,
            };
        if (quotaInFlight) return quotaInFlight;
        // Quota needs the Management key; the model key answers 401 there.
        const key = managementKey(settings.managementApiKey);
        const request = (async (): Promise<QuotaResult> => {
            if (!key)
                return {
                    report: { at: Date.now(), windows: [], errors: [] },
                    management: false,
                };
            const result = await fetchQuota({
                root: settings.baseUrl,
                apiKey: key,
            });
            const hasData =
                result.report.windows.length > 0 ||
                result.report.credits?.total !== undefined;
            quotaCache.at = Date.now();
            quotaCache.ttl = hasData
                ? settings.quota.refreshMinutes * 60_000
                : QUOTA_RETRY_TTL_MS;
            quotaCache.report = result.report;
            quotaCache.management = result.management;
            return result;
        })();
        quotaInFlight = request;
        try {
            return await request;
        } finally {
            quotaInFlight = undefined;
        }
    }

    let quotaTicker: ReturnType<typeof setInterval> | undefined;

    function safeStatus(
        ctx: ExtensionContext,
        value: string | undefined,
    ): void {
        try {
            ctx.ui.setStatus(STATUS_KEY, value);
        } catch {
            // The session may have been replaced or reloaded while quota was in flight.
        }
    }

    async function updateStatus(
        ctx: ExtensionContext,
        force = false,
    ): Promise<void> {
        // The footer describes this provider's plan, so it needs a ZenMux model;
        // `/zenmux-quota` still opens the panel on any provider.
        if (
            !settings.quota.show ||
            !hasQuotaKey() ||
            ctx.model?.provider !== PROVIDER_ID
        ) {
            safeStatus(ctx, undefined);
            return;
        }
        try {
            const result = await getQuota(force);
            const report = result.report;
            const hasNumbers =
                report.credits?.total !== undefined ||
                (report.plan !== undefined && report.windows.length > 0);
            // A free plan is Studio-only and billed as PAYG, so its footer is the
            // balance; a paid plan draws its windows instead.
            safeStatus(
                ctx,
                result.management && hasNumbers
                    ? statusText(report, {
                          now: Date.now(),
                          windows: settings.quota.windows,
                      })
                    : undefined,
            );
        } catch {
            safeStatus(ctx, "zenmux ?");
        }
    }

    /** Quota reads a Management key; the model key cannot answer for it. */
    function hasQuotaKey(): boolean {
        return managementKey(settings.managementApiKey) !== undefined;
    }

    function startQuotaTicker(ctx: ExtensionContext): void {
        stopQuotaTicker();
        quotaTicker = setInterval(() => void updateStatus(ctx), QUOTA_TICK_MS);
        quotaTicker.unref?.();
    }

    function stopQuotaTicker(): void {
        if (quotaTicker === undefined) return;
        clearInterval(quotaTicker);
        quotaTicker = undefined;
    }

    pi.registerCommand("zenmux-quota", {
        description: "Show ZenMux quota, balance and plan",
        handler: async (args, ctx) => {
            const force = args.trim().toLowerCase() === "refresh";
            const result = await getQuota(force);
            if (!result.management) {
                ctx.ui.notify(MISSING_MANAGEMENT, "warning");
                return;
            }
            const report = result.report;
            await showPanel(ctx, {
                title: quotaTitle(report),
                lines: reportRows(report),
            });
            await updateStatus(ctx);
        },
    });

    pi.registerCommand("zenmux-settings", {
        description:
            "Configure ZenMux surface, base URL, catalog pruning and quota",
        handler: async (_args, ctx) =>
            settingsMenu(ctx, {
                providerId: PROVIDER_ID,
                getSettings: () => settings,
                persistSettings: () => saveSettings(settings),
                updateStatus,
                modelCount: () => state.models.length,
                reload: () => {
                    rebuild();
                    pi.registerProvider(PROVIDER_ID, {
                        name: PROVIDER_NAME,
                        baseUrl: responsesBase(settings.baseUrl),
                        api: "openai-responses",
                        apiKey: process.env.ZENMUX_API_KEY?.trim()
                            ? "$ZENMUX_API_KEY"
                            : undefined,
                        oauth: createZenMuxOAuth(() => settings.baseUrl),
                        models: state.models,
                        streamSimple: (model, context, options) =>
                            responsesApi.streamSimple(model, context, options),
                        refreshModels: (context) => refreshCatalog(context),
                    });
                },
            }),
    });

    pi.registerCommand("zenmux-tokens", {
        description:
            "Show estimated context tokens and the last response token usage",
        handler: async (_args, ctx) => {
            const current = ctx.model?.id ?? "no model";
            const lines = tokenRows({
                context: ctx.getContextUsage(),
                last: lastResponse(ctx.sessionManager.getEntries()),
                current,
            });
            await showPanel(ctx, {
                title: `ZenMux tokens · ${current}`,
                lines,
            });
        },
    });

    pi.on("session_start", (_event, ctx) => {
        void updateStatus(ctx);
        startQuotaTicker(ctx);
    });
    pi.on("session_shutdown", () => {
        stopQuotaTicker();
    });
    pi.on("model_select", (_event, ctx) => {
        void updateStatus(ctx, true);
    });
    pi.on("agent_end", (_event, ctx) => {
        void updateStatus(ctx);
    });
}
