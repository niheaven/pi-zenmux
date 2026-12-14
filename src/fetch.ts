// The one network call this extension makes on its own: the model list. No
// request here reaches a model; the catalog and the quota probe are plain GETs.

import { asArray, asNumber, asObject, asString } from "./json.ts";
import type { ZenMuxEntry } from "./models.ts";
import { modelsUrl } from "./providers.ts";

const TIMEOUT_MS = 10_000;

function withTimeout(signal: AbortSignal | undefined): AbortSignal {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** GET /models, decoded to the few fields the catalog reads. */
export async function fetchCatalog({
    root,
    apiKey,
    signal,
    fetchImpl = fetch,
}: {
    root: string;
    apiKey: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
}): Promise<ZenMuxEntry[]> {
    const response = await fetchImpl(modelsUrl(root), {
        headers: {
            authorization: `Bearer ${apiKey}`,
            accept: "application/json",
        },
        signal: withTimeout(signal),
    });
    if (!response.ok)
        throw new Error(
            `ZenMux GET /models failed with HTTP ${response.status}`,
        );
    const body = asObject(await response.json());
    const data = asArray(body?.data);
    if (!data) throw new Error("ZenMux GET /models returned no data array");
    const entries: ZenMuxEntry[] = [];
    for (const item of data) {
        const record = asObject(item);
        const id = asString(record?.id);
        if (!record || !id) continue;
        entries.push(decodeEntry(id, record));
    }
    if (entries.length === 0)
        throw new Error("ZenMux GET /models returned no usable models");
    return entries;
}

function strings(value: unknown): string[] | undefined {
    const list = asArray(value);
    if (!list) return undefined;
    const out = list.filter((item): item is string => typeof item === "string");
    return out.length > 0 ? out : undefined;
}

function decodeEntry(id: string, record: Record<string, unknown>): ZenMuxEntry {
    const capabilities = asObject(record.capabilities);
    return {
        id,
        display_name: asString(record.display_name),
        publish_time: asString(record.publish_time),
        input_modalities: strings(record.input_modalities),
        output_modalities: strings(record.output_modalities),
        context_length: asNumber(record.context_length),
        max_tokens: asNumber(record.max_tokens),
        capabilities:
            capabilities === undefined
                ? undefined
                : { reasoning: capabilities.reasoning === true },
        pricings: decodePricings(asObject(record.pricings)),
    };
}

const PRICING_KEYS = [
    "prompt",
    "completion",
    "input_cache_read",
    "input_cache_write",
    "input_cache_write_5_min",
] as const;

function decodePricings(
    value: Record<string, unknown> | undefined,
): ZenMuxEntry["pricings"] {
    if (!value) return undefined;
    const out: NonNullable<ZenMuxEntry["pricings"]> = {};
    for (const key of PRICING_KEYS) {
        const list = asArray(value[key]);
        if (!list) continue;
        out[key] = list.flatMap((item) => {
            const entry = asObject(item);
            return entry
                ? [
                      {
                          value: entry.value,
                          unit: entry.unit,
                          currency: entry.currency,
                          conditions: entry.conditions,
                      },
                  ]
                : [];
        });
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
