import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { managementKey } from "./account.ts";
import { DEFAULT_MAX_AGE_MONTHS } from "./catalog.ts";
import { normalizeSurface, type ZenMuxSettings } from "./config.ts";
import { normalizeRoot } from "./providers.ts";

export type SettingsHost = {
    providerId: string;
    getSettings(): ZenMuxSettings;
    persistSettings(): void;
    updateStatus(ctx: ExtensionCommandContext, force?: boolean): Promise<void>;
    modelCount(): number;
    /** Rebuild the catalog after a surface, root, merge or age-limit change. */
    reload(): void;
};

type MenuEntry = { label: string; edit(): Promise<boolean> };

async function editChoice(
    ctx: ExtensionCommandContext,
    title: string,
    options: string[],
    apply: (value: string) => void,
): Promise<boolean> {
    const next = await ctx.ui.select(title, options);
    if (!next) return false;
    apply(next);
    return true;
}

const SURFACES = ["responses", "messages"];
const SYNC_LABELS = [
    "every startup",
    "every 6h",
    "every 12h",
    "every 24h",
    "every 7 days",
];
const SYNC_HOURS = [0, 6, 12, 24, 168];
const AGE_LABELS = ["no limit", "6", "12", "18", "24"];

function ageLabel(months: number | undefined): string {
    return months === undefined || months === 0
        ? "no limit"
        : `${months} months`;
}

/** Never the whole secret: the menu is rendered on screen and in logs. */
function keyLabel(key: string | undefined): string {
    return key ? `set (…${key.slice(-4)})` : "not set";
}

/** Fetches the catalog over the network now, so the picker shows the live list. */
async function syncModels(
    ctx: ExtensionCommandContext,
    host: SettingsHost,
): Promise<void> {
    try {
        await ctx.modelRegistry.refresh({
            force: true,
            providers: [host.providerId],
        });
        ctx.ui.notify(`ZenMux models refreshed (${host.modelCount()})`, "info");
    } catch (error) {
        ctx.ui.notify(
            `Model refresh failed: ${error instanceof Error ? error.message : String(error)}`,
            "error",
        );
    }
}

function menuEntries(
    ctx: ExtensionCommandContext,
    host: SettingsHost,
    settings: ZenMuxSettings,
): MenuEntry[] {
    const syncIndex = Math.max(0, SYNC_HOURS.indexOf(settings.modelSyncHours));
    return [
        {
            label: `Chat surface: ${settings.surface}`,
            edit: () =>
                editChoice(ctx, "Chat surface", [...SURFACES], (value) => {
                    settings.surface = normalizeSurface(value);
                    host.reload();
                }),
        },
        {
            label: `Base URL: ${settings.baseUrl}`,
            edit: async () => {
                const answer = await ctx.ui.input("Base URL", settings.baseUrl);
                if (!answer) return false;
                settings.baseUrl = normalizeRoot(answer);
                host.reload();
                return true;
            },
        },
        {
            label: `Management API key: ${keyLabel(managementKey(settings.managementApiKey))}`,
            edit: async () => {
                const answer = await ctx.ui.input(
                    "ZenMux Management API key (empty clears it)",
                    "sk-…",
                );
                if (answer === undefined) return false;
                settings.managementApiKey = answer.trim();
                void host.updateStatus(ctx, true);
                return true;
            },
        },
        {
            label: `Merge model families: ${settings.mergeFamilies ? "on" : "off"}`,
            edit: () =>
                editChoice(
                    ctx,
                    "Merge model families",
                    ["on", "off"],
                    (value) => {
                        settings.mergeFamilies = value === "on";
                        host.reload();
                    },
                ),
        },
        {
            label: `Model refresh: ${SYNC_LABELS[syncIndex]}`,
            edit: () =>
                editChoice(ctx, "Model refresh", SYNC_LABELS, (value) => {
                    settings.modelSyncHours =
                        SYNC_HOURS[SYNC_LABELS.indexOf(value)] ?? 6;
                }),
        },
        {
            label: `Chat age limit: ${ageLabel(settings.maxAgeMonths.chat ?? DEFAULT_MAX_AGE_MONTHS.chat)}`,
            edit: () =>
                editChoice(ctx, "Chat age limit", AGE_LABELS, (value) => {
                    const months = value === "no limit" ? 0 : Number(value);
                    settings.maxAgeMonths = {
                        ...settings.maxAgeMonths,
                        chat: months,
                    };
                    host.reload();
                }),
        },
        {
            label: `Quota footer: ${settings.quota.show ? "shown" : "hidden"}`,
            edit: () =>
                editChoice(
                    ctx,
                    "Quota footer",
                    ["shown", "hidden"],
                    (value) => {
                        settings.quota.show = value === "shown";
                    },
                ),
        },
        {
            label: `Quota footer lines: ${settings.quota.windows}`,
            edit: () =>
                editChoice(
                    ctx,
                    "Quota footer lines",
                    ["1", "2", "3"],
                    (value) => {
                        settings.quota.windows = Number(value);
                    },
                ),
        },
        {
            label: `Quota cache TTL: ${settings.quota.refreshMinutes} min`,
            edit: () =>
                editChoice(
                    ctx,
                    "Quota cache TTL",
                    ["1", "5", "15", "30", "60"],
                    (value) => {
                        settings.quota.refreshMinutes = Number(value);
                    },
                ),
        },
    ];
}

/** The /zenmux-settings dialog: one row per setting, then Done. */
export async function settingsMenu(
    ctx: ExtensionCommandContext,
    host: SettingsHost,
): Promise<void> {
    const settings = host.getSettings();
    for (;;) {
        const entries = menuEntries(ctx, host, settings);
        const labels = entries.map((entry) => entry.label);
        const choice = await ctx.ui.select(
            `ZenMux settings (${host.modelCount()} models)`,
            [...labels, "Refresh models now", "Done"],
        );
        if (!choice || choice === "Done") break;
        if (choice === "Refresh models now") {
            await syncModels(ctx, host);
            continue;
        }
        const entry = entries.find((candidate) => candidate.label === choice);
        if (!entry) continue;
        if (await entry.edit()) host.persistSettings();
    }
}
