// ZenMux quota and balance from the Management API. It shares the /api/v1
// prefix with the model API but needs a Management key (a normal key answers
// 401/403), so a probe with the account key reports "no management key" instead
// of an error the footer would show as a failure.

import { asNumber, asObject, asString } from "./json.ts";
import { managementUrl } from "./providers.ts";

export type QuotaWindow = {
    key: string;
    label: string;
    percentRemaining: number;
    resetsAt?: number;
    used?: number;
    limit?: number;
    remainingResets?: number;
};

export type QuotaReport = {
    at: number;
    windows: QuotaWindow[];
    errors: string[];
    /** Subscription plan; absent on a free account, which has no windows. */
    plan?: {
        tier?: string;
        amountUsd?: number;
        interval?: string;
        expiresAt?: string;
    };
    accountStatus?: string;
    /** Pay-as-you-go credits in USD; total = topUp + bonus. */
    credits?: { total?: number; topUp?: number; bonus?: number };
};

const TIMEOUT_MS = 15_000;

/** Subscription detail reports 0-1 fractions; the footer wants a percentage. */
function percentRemaining(value: unknown): number | undefined {
    const fraction = asNumber(value);
    if (fraction === undefined) return undefined;
    const clamped = Math.min(1, Math.max(0, fraction));
    return Math.round((1 - clamped) * 1000) / 10;
}

function resetAt(value: unknown): number | undefined {
    const text = asString(value);
    if (!text) return undefined;
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? parsed : undefined;
}

const WINDOWS: readonly {
    key: string;
    label: string;
    field: string;
    unit: string;
}[] = [
    { key: "5h", label: "5h", field: "quota_5_hour", unit: "5h" },
    { key: "7d", label: "7d", field: "quota_7_day", unit: "1w" },
    { key: "monthly", label: "monthly", field: "quota_monthly", unit: "1mo" },
];

function decodeWindow(
    record: Record<string, unknown>,
    key: string,
    label: string,
): QuotaWindow | undefined {
    const remaining = percentRemaining(record.usage_percentage);
    const resetsAt = resetAt(record.resets_at);
    if (remaining === undefined && resetsAt === undefined) return undefined;
    return {
        key,
        label,
        percentRemaining: remaining ?? 100,
        resetsAt,
        used: asNumber(record.used_flows),
        limit: asNumber(record.max_flows),
        remainingResets: asNumber(record.remaining_resets),
    };
}

export type FetchedQuota = {
    report: QuotaReport;
    /** False when the key is not a Management key; the footer hides quota then. */
    management: boolean;
};

function withTimeout(signal: AbortSignal | undefined): AbortSignal {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function getJson(
    url: string,
    apiKey: string,
    signal: AbortSignal,
    fetchImpl: typeof fetch,
): Promise<{
    ok: boolean;
    status: number;
    body?: Record<string, unknown> | undefined;
}> {
    const response = await fetchImpl(url, {
        headers: {
            authorization: `Bearer ${apiKey}`,
            accept: "application/json",
        },
        signal,
    });
    if (!response.ok) return { ok: false, status: response.status };
    const body = asObject(await response.json().catch(() => undefined));
    return { ok: true, status: response.status, body };
}

/**
 * Subscription detail, then the PAYG balance. A 401/403 means the key is a
 * normal API key, which is not an error: quota simply stays unavailable.
 */
export async function fetchQuota({
    root,
    apiKey,
    signal,
    fetchImpl = fetch,
}: {
    root: string;
    apiKey: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
}): Promise<FetchedQuota> {
    const deadline = withTimeout(signal);
    const errors: string[] = [];
    const detail = await getJson(
        managementUrl(root, "/subscription/detail"),
        apiKey,
        deadline,
        fetchImpl,
    ).catch((error) => {
        errors.push(error instanceof Error ? error.message : String(error));
        return { ok: false, status: 0, body: undefined };
    });
    if (!detail.ok && (detail.status === 401 || detail.status === 403))
        return {
            report: {
                at: Date.now(),
                windows: [],
                errors: [],
            },
            management: false,
        };
    if (!detail.ok) {
        errors.push(`subscription detail failed with HTTP ${detail.status}`);
        return {
            report: { at: Date.now(), windows: [], errors },
            management: true,
        };
    }

    const data = asObject(detail.body?.data);
    const windows: QuotaWindow[] = [];
    for (const spec of WINDOWS) {
        const record = asObject(data?.[spec.field]);
        if (!record) continue;
        const window = decodeWindow(record, spec.key, spec.label);
        if (window) windows.push(window);
    }
    const planRecord = asObject(data?.plan);
    const tier = asString(planRecord?.tier);
    // A free account has no plan and no windows; its credits are the whole story.
    const paid = tier !== undefined && tier.toLowerCase() !== "free";
    const balance = await getJson(
        managementUrl(root, "/payg/balance"),
        apiKey,
        deadline,
        fetchImpl,
    ).catch(() => ({ ok: false, status: 0, body: undefined }));
    const balanceData = asObject(balance.body?.data);
    return {
        report: {
            at: Date.now(),
            windows,
            errors,
            plan:
                planRecord && paid
                    ? {
                          tier,
                          amountUsd: asNumber(planRecord.amount_usd),
                          interval: asString(planRecord.interval),
                          expiresAt: asString(planRecord.expires_at),
                      }
                    : undefined,
            accountStatus: asString(data?.account_status),
            // `/payg/balance` reports total_credits = top_up_credits + bonus_credits.
            credits: {
                total: asNumber(balanceData?.total_credits),
                topUp: asNumber(balanceData?.top_up_credits),
                bonus: asNumber(balanceData?.bonus_credits),
            },
        },
        management: true,
    };
}
