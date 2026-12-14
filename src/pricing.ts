// ZenMux prices a model once per upstream provider it can route to, each entry
// already at its effective (discounted) price. The cheapest entry is the
// floor, so every list is folded to its minimum; that is also what the model
// page shows as the range's low end.
//
// Only text prices reach pi: it has one rate per input/output/cache side plus
// request-wide input tiers, and per-image or per-second prices have no place in
// that shape.

export type PriceEntry = {
    value?: unknown;
    unit?: unknown;
    currency?: unknown;
    conditions?: unknown;
};

export type Pricings = Record<string, PriceEntry[] | undefined>;

/** pi's cost shape, kept structural so this module needs no pi types. */
export type Cost = {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    tiers?: {
        input: number;
        output: number;
        cacheRead: number;
        cacheWrite: number;
        inputTokensAbove: number;
    }[];
};

const ZERO: Cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

type Bucket = { size: number; value: number };

function condition(entry: PriceEntry): {
    unit?: string;
    gte?: number;
    gt?: number;
    lte?: number;
    lt?: number;
} {
    const record = entry.conditions;
    if (!record || typeof record !== "object" || Array.isArray(record))
        return {};
    const prompt = (record as Record<string, unknown>).prompt_tokens;
    if (!prompt || typeof prompt !== "object" || Array.isArray(prompt))
        return {};
    const value = prompt as Record<string, unknown>;
    const num = (input: unknown) =>
        typeof input === "number" && Number.isFinite(input) ? input : undefined;
    return {
        unit: typeof value.unit === "string" ? value.unit : undefined,
        gte: num(value.gte),
        gt: num(value.gt),
        lte: num(value.lte),
        lt: num(value.lt),
    };
}

/** A condition's threshold in tokens; `0` when the entry has none. */
function thresholdTokens(entry: PriceEntry): number {
    const { unit, gte, gt } = condition(entry);
    const value = gte ?? gt ?? 0;
    return value * (unit === "kTokens" ? 1000 : 1);
}

/** Every per-million effective price, base and tiers, for one pricing key. */
function perMillion(entries: PriceEntry[] | undefined): {
    base?: number;
    tiers: Bucket[];
} {
    const buckets: Bucket[] = [];
    let base: number | undefined;
    for (const entry of entries ?? []) {
        if (entry.unit !== undefined && entry.unit !== "perMTokens") continue;
        const value = typeof entry.value === "number" ? entry.value : undefined;
        if (value === undefined || !Number.isFinite(value)) continue;
        const size = thresholdTokens(entry);
        if (size === 0)
            base = base === undefined ? value : Math.min(base, value);
        else buckets.push({ size, value });
    }
    // One threshold can list several upstream prices; the cheapest applies.
    const tiers: Bucket[] = [];
    for (const bucket of buckets) {
        const existing = tiers.find((tier) => tier.size === bucket.size);
        if (existing) existing.value = Math.min(existing.value, bucket.value);
        else tiers.push({ ...bucket });
    }
    tiers.sort((left, right) => left.size - right.size);
    return { base, tiers };
}

/**
 * pi's `inputTokensAbove` is exclusive, matching ZenMux's `gt` step; an entry
 * expressed as `gte N` (the "no upper bound" spelling) becomes the tier at N.
 */
export function toCost(pricings: Pricings | undefined): Cost {
    const input = perMillion(pricings?.prompt);
    const output = perMillion(pricings?.completion);
    const read = perMillion(pricings?.input_cache_read);
    const write = perMillion(
        pricings?.input_cache_write ?? pricings?.input_cache_write_5_min,
    );
    if (
        input.base === undefined &&
        output.base === undefined &&
        input.tiers.length === 0 &&
        output.tiers.length === 0
    )
        return { ...ZERO };

    const base: Cost = {
        input: input.base ?? 0,
        output: output.base ?? 0,
        cacheRead: read.base ?? 0,
        cacheWrite: write.base ?? 0,
    };
    const sizes = new Set<number>();
    for (const list of [input, output, read, write])
        for (const tier of list.tiers) sizes.add(tier.size);
    if (sizes.size === 0) return base;

    const tierValue = (
        list: { base?: number; tiers: Bucket[] },
        size: number,
    ) => list.tiers.find((tier) => tier.size === size)?.value ?? list.base ?? 0;
    return {
        ...base,
        tiers: [...sizes]
            .sort((left, right) => left - right)
            .map((size) => ({
                input: tierValue(input, size),
                output: tierValue(output, size),
                cacheRead: tierValue(read, size),
                cacheWrite: tierValue(write, size),
                inputTokensAbove: size,
            })),
    };
}
