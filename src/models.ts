// A live ZenMux entry becomes a pi model. pi has one chat API surface per model,
// so the surface is a choice, not a per-model fact: every chat model uses the
// one picked in settings. Every other kind (image, video, speech, transcription,
// embedding, decision, rerank) needs an image or classifier API that ZenMux does
// not serve, so those entries stay out of the catalog.

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { type CatalogEntry, kindOf, nameOf, pruned } from "./catalog.ts";
import { asNumber, asString } from "./json.ts";
import { type Pricings, toCost } from "./pricing.ts";
import { messagesBase, responsesBase, type Surface } from "./providers.ts";

export type ZenMuxEntry = CatalogEntry & {
    max_tokens?: number;
    context_length?: number;
    capabilities?: { reasoning?: boolean };
    pricings?: Pricings;
};

type ChatModel = Extract<ProviderModelConfig, { type?: "chat" }>;

/**
 * The Responses surface takes reasoning.effort and the Messages surface takes
 * Anthropic thinking budgets; pi spells both as thinking levels. A reasoning
 * model exposes the effort levels, a non-reasoning one exposes none.
 */
export const REASONING_LEVELS = {
    off: null,
    minimal: null,
    low: "low",
    medium: "medium",
    high: "high",
    xhigh: "xhigh",
    max: "max",
} as const;

/**
 * pi's OpenAI-Responses compatibility flags, applied to every Responses model.
 * `promptCacheKeyMode: "auto"` is pi's own default: it sends `prompt_cache_key`
 * from the session id, so one conversation sticks to one cache-affinity route.
 */
export const responsesCompat = {
    supportsStrictMode: false,
    supportsMaxOutputTokens: true,
    supportsOpenAIGrammarTools: false,
    supportsLongCacheRetention: false,
    promptCacheKeyMode: "auto",
} as const;

/** The Anthropic Messages API reads its own schema, not the Responses flags. */
export const MESSAGES_COMPAT = {
    supportsStrictMode: false,
} as const;

const DEFAULT_CONTEXT = 200_000;
const DEFAULT_OUTPUT = 32_000;
const VENDOR_PREFIX = /^[^:]{1,24}:\s+/;

export function displayName(entry: ZenMuxEntry): string {
    const raw = asString(entry.display_name)?.trim() || nameOf(entry.id);
    // "OpenAI: GPT-6.3 Astra" -> "GPT-6.3 Astra"; the picker groups by provider.
    return raw.replace(VENDOR_PREFIX, "") || raw;
}

function modalities(entry: ZenMuxEntry): ("text" | "image")[] {
    const input = entry.input_modalities ?? ["text"];
    return input.includes("image") ? ["text", "image"] : ["text"];
}

function chatModel(
    entry: ZenMuxEntry,
    surface: Surface,
    root: string,
): ChatModel {
    const reasoning = entry.capabilities?.reasoning === true;
    return {
        id: entry.id,
        name: displayName(entry),
        api: surface === "messages" ? "anthropic-messages" : "openai-responses",
        baseUrl:
            surface === "messages" ? messagesBase(root) : responsesBase(root),
        input: modalities(entry),
        cost: toCost(entry.pricings),
        reasoning,
        contextWindow: asNumber(entry.context_length) ?? DEFAULT_CONTEXT,
        maxTokens: asNumber(entry.max_tokens) ?? DEFAULT_OUTPUT,
        ...(reasoning ? { thinkingLevelMap: REASONING_LEVELS } : {}),
        compat: surface === "messages" ? MESSAGES_COMPAT : responsesCompat,
    };
}

/** One entry as a pi model, or undefined for a kind pi cannot drive here. */
export function toModel(
    entry: ZenMuxEntry,
    options: { surface: Surface; root: string },
): ProviderModelConfig | undefined {
    if (kindOf(entry) !== "chat") return undefined;
    return chatModel(entry, options.surface, options.root);
}

export type BuildOptions = {
    surface: Surface;
    root: string;
    maxAgeMonths?: Readonly<Record<string, number>>;
    /** Fold each family to its newest member; defaults to true. */
    mergeFamilies?: boolean;
    /** Authority list: only these ids, in this order. Omit for every entry. */
    ids?: readonly string[];
    now?: number;
};

/**
 * The catalog pi shows: live entries mapped to models, with the families ZenMux
 * still serves folded to their newest member and old kinds dropped.
 */
export function buildModels(
    entries: readonly ZenMuxEntry[],
    options: BuildOptions,
): ProviderModelConfig[] {
    const allowed =
        options.ids === undefined ? undefined : new Set(options.ids);
    const listed = allowed
        ? entries.filter((entry) => allowed.has(entry.id))
        : entries;
    const deprecated = pruned(listed, {
        now: options.now,
        maxAgeMonths: options.maxAgeMonths,
        mergeFamilies: options.mergeFamilies,
    });
    const models: ProviderModelConfig[] = [];
    const seen = new Set<string>();
    for (const entry of listed) {
        if (deprecated.has(entry.id)) continue;
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        const model = toModel(entry, options);
        if (model) models.push(model);
    }
    return models;
}
