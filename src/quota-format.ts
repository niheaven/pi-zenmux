// Footer and panel rendering for the ZenMux quota report.

import type { QuotaReport, QuotaWindow } from "./quota.ts";

const BAR_WIDTH = 10;
/** A terminal that takes no colours still gets the cells, just uncoloured. */
const COLOR = !(process.env.NO_COLOR || process.env.TERM === "dumb");

export function countdown(
    resetsAt: number | undefined,
    now = Date.now(),
): string | undefined {
    if (resetsAt === undefined) return undefined;
    const ms = resetsAt - now;
    if (ms <= 0) return "now";
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return "<1m";
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h${minutes % 60 ? `${minutes % 60}m` : ""}`;
    const days = Math.floor(hours / 24);
    return `${days}d${hours % 24 ? `${hours % 24}h` : ""}`;
}

/** Filled circle follows the lowest remaining percentage in the footer. */
function gauge(percent: number | undefined): string {
    if (percent === undefined) return "◔";
    if (percent >= 75) return "●";
    if (percent >= 50) return "◕";
    if (percent >= 25) return "◑";
    if (percent > 0) return "◔";
    return "○";
}

/**
 * Ten cells: green at 50%+ remaining, yellow at 20%+, red below. Colours are
 * SGR escapes, which `visibleWidth` measures as zero width; a terminal that
 * takes none (`NO_COLOR`, `TERM=dumb`) gets the same cells uncoloured.
 */
function bar(percent: number | undefined): string {
    const filled =
        percent === undefined
            ? 0
            : Math.round(
                  (Math.min(100, Math.max(0, percent)) / 100) * BAR_WIDTH,
              );
    const empty = "░".repeat(BAR_WIDTH - filled);
    if (!COLOR) return `${"█".repeat(filled)}${empty}`;
    let sgr = 31;
    if (percent !== undefined && percent >= 50) sgr = 32;
    else if (percent !== undefined && percent >= 20) sgr = 33;
    return `[${sgr}m${"█".repeat(filled)}[39m${empty}`;
}

/** A colored bar followed by the percentage; the footer and the panel share it. */
export function usage(percent: number | undefined): string {
    const rounded = percent === undefined ? "--" : `${Math.round(percent)}%`;
    return `${bar(percent)} ${rounded}`;
}

export type StatusOptions = {
    now?: number;
    windows?: number;
};

function lowestRemaining(values: (number | undefined)[]): number | undefined {
    const numbers = values.filter(
        (value): value is number => value !== undefined,
    );
    return numbers.length > 0 ? Math.min(...numbers) : undefined;
}

function nearestReset(
    values: (number | undefined)[],
    now: number,
): string | undefined {
    const future = values
        .filter((value): value is number => value !== undefined && value > now)
        .sort((left, right) => left - right);
    return future.length === 0 ? undefined : countdown(future[0], now);
}

/** One footer line: a gauge, the lowest window's usage, and the nearest reset. */
export function statusText(
    report: QuotaReport,
    options: StatusOptions = {},
): string {
    const now = options.now ?? Date.now();
    // Windows are a subscription fact; without a plan only the credits apply.
    const shown = report.plan
        ? selectWindows(report, options.windows ?? 2)
        : [];
    const total = report.credits?.total;
    if (shown.length === 0) {
        return total === undefined ? "zenmux ?" : `zenmux ${formatUsd(total)}`;
    }
    const lowest = lowestRemaining(
        shown.map((window) => window.percentRemaining),
    );
    const reset = nearestReset(
        shown.map((window) => window.resetsAt),
        now,
    );
    const parts = shown.map(
        (window) => `${window.label} ${usage(window.percentRemaining)}`,
    );
    // The credit total is the number that actually runs out, so it rides along.
    if (total !== undefined) parts.push(formatUsd(total));
    return [
        gauge(lowest),
        `zenmux`,
        parts.join(" "),
        reset ? `↻${reset}` : undefined,
    ]
        .filter(Boolean)
        .join(" ");
}

/** A window count of 0 means every window the report has. */
export function selectWindows(
    report: QuotaReport,
    count: number,
): QuotaWindow[] {
    const ordered = [...report.windows].sort(
        (left, right) => rank(left.key) - rank(right.key),
    );
    if (count <= 0) return ordered;
    return ordered.slice(0, count);
}

function rank(key: string): number {
    if (key === "5h") return 0;
    if (key === "7d") return 1;
    if (key === "monthly") return 2;
    return 3;
}

export function formatUsd(value: number): string {
    return `$${value.toFixed(value < 1 ? 3 : 2)}`;
}

/** "month" -> "/mo"; an unknown or missing interval adds nothing. */
function intervalSuffix(interval: string | undefined): string {
    if (interval === "month") return "/mo";
    if (interval === "year") return "/yr";
    return "";
}

export function quotaTitle(report: QuotaReport): string {
    const tier = report.plan?.tier ? ` ${report.plan.tier}` : "";
    return `ZenMux quota${tier}`;
}

function creditRow(
    label: string,
    value: number | undefined,
): string | undefined {
    return value === undefined
        ? undefined
        : `${label.padEnd(9)} ${formatUsd(value)}`;
}

/** The three numbers `/payg/balance` reports; total = topped up + bonus. */
function creditRows(credits: QuotaReport["credits"]): string[] {
    const rows = [
        creditRow("Balance", credits?.total),
        creditRow("Topped Up", credits?.topUp),
        creditRow("Bonus", credits?.bonus),
    ].filter((row): row is string => row !== undefined);
    return rows.length === 0 ? [] : ["PAYG credits", ...rows];
}

function windowRows(windows: readonly QuotaWindow[], now: number): string[] {
    if (windows.length === 0) return ["No window usage reported."];
    return windows.map((window) => {
        const reset = countdown(window.resetsAt, now);
        const flows =
            window.used === undefined || window.limit === undefined
                ? ""
                : ` (${window.used}/${window.limit} flows)`;
        const extra =
            window.remainingResets === undefined || window.remainingResets === 0
                ? ""
                : ` · ${window.remainingResets} resets left`;
        return (
            `${window.label.padEnd(8)} ${usage(window.percentRemaining).padStart(4)} left${flows}${extra}` +
            (reset ? ` · resets in ${reset}` : "")
        );
    });
}

function planRow(plan: NonNullable<QuotaReport["plan"]>): string {
    const amount =
        plan.amountUsd === undefined
            ? ""
            : ` ${formatUsd(plan.amountUsd)}${intervalSuffix(plan.interval)}`;
    return `plan: ${plan.tier ?? "?"}${amount}`;
}

/** "renews: 2027-01-01"; a free plan has no expiry. */
function renewalRow(plan: NonNullable<QuotaReport["plan"]>): string[] {
    return plan.expiresAt ? [`renews: ${plan.expiresAt.slice(0, 10)}`] : [];
}

export function reportRows(report: QuotaReport, now = Date.now()): string[] {
    const rows: string[] = [];
    if (report.plan)
        rows.push(planRow(report.plan), ...renewalRow(report.plan));
    if (report.accountStatus) rows.push(`status: ${report.accountStatus}`);
    rows.push("");
    // A free account has no plan and no windows, so the credits stand alone.
    if (report.plan) rows.push(...windowRows(report.windows, now), "");
    rows.push(...creditRows(report.credits));
    if (report.errors.length > 0)
        rows.push("", ...report.errors.map((error) => `! ${error}`));
    return rows;
}
