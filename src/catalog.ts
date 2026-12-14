// ZenMux keeps every generation it still serves, so the live list carries the
// doubles a picker should not show. Three rules decide what stays:
//
//   1. Family: vendor + name with version digits flattened and a snapshot tail
//      dropped, so "glm-5.4" and "glm-4.5" are one family and "gpt-5.4-mini"
//      stays apart from "gpt-5.4".
//   2. Duplicates: only the newest member of a family survives. On one date the
//      rolling id (no snapshot tail) wins. A setting turns this rule off.
//   3. Age: a kind listed in MAX_AGE_MONTHS also drops whatever was published
//      longer ago than that. Kinds left out keep their whole history once the
//      duplicates are gone.
//
// Pruned models are marked deprecated instead of removed: pi still resolves a
// session that names one, and the picker hides it.

export type Kind =
    | "chat"
    | "image"
    | "video"
    | "speech"
    | "transcription"
    | "embedding"
    | "decision"
    | "rerank";

/** Kinds that also drop old models. A kind left out has no age limit. */
export const DEFAULT_MAX_AGE_MONTHS: Readonly<Record<string, number>> = {
    chat: 12,
};

export type CatalogEntry = {
    id: string;
    display_name?: string;
    publish_time?: string;
    input_modalities?: string[];
    output_modalities?: string[];
};

const OUTPUT_KINDS: readonly [string, Kind][] = [
    ["image", "image"],
    ["video", "video"],
    ["speech", "speech"],
    ["transcription", "transcription"],
    ["embeddings", "embedding"],
    ["decisions", "decision"],
    ["rerank", "rerank"],
];

/** The kind a model serves, from what it produces; plain text is chat. */
export function kindOf(entry: CatalogEntry): Kind {
    // Text output keeps a model in the chat list even beside decisions.
    const output = entry.output_modalities ?? ["text"];
    if (output.includes("text")) {
        // Audio-only input that answers in text transcribes.
        const input = entry.input_modalities ?? [];
        if (input.includes("audio") && !input.includes("text"))
            return "transcription";
        return "chat";
    }
    for (const [marker, kind] of OUTPUT_KINDS)
        if (output.includes(marker)) return kind;
    return "chat";
}
const TAIL = /[-_](\d{4}|\d{6}|\d{4}-\d{2}-\d{2})$/;
const VERSION = /\d+(?:[.-]\d+)*/g;

export function nameOf(id: string): string {
    const slash = id.indexOf("/");
    return slash === -1 ? id : id.slice(slash + 1);
}

export function vendorOf(id: string): string {
    const slash = id.indexOf("/");
    return slash === -1 ? "" : id.slice(0, slash);
}

export function hasSnapshotTail(id: string): boolean {
    return TAIL.test(nameOf(id));
}

/** "deepseek-v4.1-flash" -> "deepseek-v#-flash"; "qwen3.8-max-0902" -> "qwen#-max". */
export function familyStem(name: string): string {
    return name
        .replace(TAIL, "")
        .replace(VERSION, "#")
        .replace(/#(?:[-.]#)+/g, "#");
}

export function familyKey(entry: CatalogEntry): string {
    return `${kindOf(entry)}~${vendorOf(entry.id)}~${familyStem(nameOf(entry.id))}`;
}

function dateOf(entry: CatalogEntry): string {
    return entry.publish_time ?? "";
}

/** Whether candidate replaces current: newer date, or the rolling id on one date. */
export function supersedes(
    candidate: CatalogEntry,
    current: CatalogEntry,
): boolean {
    const mine = dateOf(candidate);
    const theirs = dateOf(current);
    if (mine !== theirs) return mine > theirs;
    return hasSnapshotTail(current.id) && !hasSnapshotTail(candidate.id);
}

/** First day a model older than this many months would fall on; undefined disables the limit. */
export function cutoffOf(months: number, now: number): string | undefined {
    if (!(months > 0)) return undefined;
    return new Date(now - months * 30.4375 * 86_400_000)
        .toISOString()
        .slice(0, 10);
}

export type PruneOptions = {
    now?: number;
    maxAgeMonths?: Readonly<Record<string, number>>;
    /** Fold each family to its newest member; defaults to true. */
    mergeFamilies?: boolean;
};

/**
 * Ids to mark deprecated: every older member of a family, plus anything past its
 * kind's age limit. now is a parameter so a test can pin the clock.
 */
export function pruned(
    entries: readonly CatalogEntry[],
    options: PruneOptions = {},
): Set<string> {
    const now = options.now ?? Date.now();
    const limits = options.maxAgeMonths ?? DEFAULT_MAX_AGE_MONTHS;
    const merge = options.mergeFamilies !== false;
    const newest = new Map<string, CatalogEntry>();
    if (merge)
        for (const entry of entries) {
            const key = familyKey(entry);
            const current = newest.get(key);
            if (!current || supersedes(entry, current)) newest.set(key, entry);
        }
    const cutoffs = new Map<string, string | undefined>();
    for (const [kind, months] of Object.entries(limits))
        cutoffs.set(kind, cutoffOf(months, now));

    const dropped = new Set<string>();
    for (const entry of entries) {
        const cutoff = cutoffs.get(kindOf(entry));
        const tooOld = cutoff !== undefined && dateOf(entry) < cutoff;
        const isNewest =
            !merge || newest.get(familyKey(entry))?.id === entry.id;
        if (tooOld || !isNewest) dropped.add(entry.id);
    }
    return dropped;
}
