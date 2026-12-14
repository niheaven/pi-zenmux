import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchQuota } from "../src/quota.ts";
import { reportRows, statusText } from "../src/quota-format.ts";

/** The Management API shapes, with stand-in figures. */
const FREE_DETAIL = {
    success: true,
    data: {
        plan: { tier: "free", amount_usd: 0, interval: "month" },
        currency: "usd",
        base_usd_per_flow: 0.03283,
        effective_usd_per_flow: 0.03283,
        account_status: "healthy",
        quota_5_hour: {
            usage_percentage: 0,
            resets_at: null,
            max_flows: 5,
            used_flows: 0,
            remaining_flows: 5,
            used_value_usd: 0,
            max_value_usd: 0.16,
            remaining_resets: 0,
        },
        quota_7_day: {
            usage_percentage: 0,
            resets_at: null,
            max_flows: 39,
            used_flows: 0,
            remaining_flows: 39,
            used_value_usd: 0,
            max_value_usd: 1.28,
        },
        quota_monthly: { max_flows: 166, max_value_usd: 5.45 },
    },
};

const BALANCE = {
    success: true,
    data: {
        currency: "usd",
        total_credits: 42.5,
        top_up_credits: 30,
        bonus_credits: 12.5,
    },
};

const PAID_DETAIL = {
    success: true,
    data: {
        ...FREE_DETAIL.data,
        plan: { tier: "pro", amount_usd: 20, interval: "month" },
    },
};

/** Answers each Management path; anything else is a 404. */
function stub(routes: Record<string, unknown>) {
    return (async (url: string) => {
        const path = url.replace("https://zenmux.ai/api/v1/management", "");
        const body = routes[path];
        if (body === undefined) return new Response("{}", { status: 404 });
        return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
        });
    }) as unknown as typeof fetch;
}

const routes = (detail: unknown, balance: unknown = BALANCE) => ({
    "/subscription/detail": detail,
    "/payg/balance": balance,
});

describe("fetchQuota", () => {
    it("reads the window usage and the PAYG credits", async () => {
        const result = await fetchQuota({
            root: "https://zenmux.ai",
            apiKey: "k",
            fetchImpl: stub(routes(PAID_DETAIL)),
        });
        assert.equal(result.management, true);
        assert.deepEqual(result.report.credits, {
            total: 42.5,
            topUp: 30,
            bonus: 12.5,
        });
        assert.equal(result.report.accountStatus, "healthy");
        // quota_monthly carries no usage, so it never becomes a window.
        assert.deepEqual(
            result.report.windows.map((window) => window.key),
            ["5h", "7d"],
        );
        assert.deepEqual(result.report.errors, []);
    });

    it("shows no plan and no windows on a free account", async () => {
        const result = await fetchQuota({
            root: "https://zenmux.ai",
            apiKey: "k",
            fetchImpl: stub(routes(FREE_DETAIL)),
        });
        assert.equal(result.report.plan, undefined);
        const rows = reportRows(result.report);
        const text = rows.join("\n");
        assert.ok(!text.includes("plan:"), text);
        assert.ok(!text.includes("flows"), text);
        // The three balance items are the detail, the footer is the summary.
        assert.deepEqual(rows.slice(-4), [
            "PAYG credits",
            "Balance   $42.50",
            "Topped Up $30.00",
            "Bonus     $12.50",
        ]);
        assert.equal(statusText(result.report), "zenmux $42.50");
    });

    it("shows a paid plan with its interval and windows", async () => {
        const result = await fetchQuota({
            root: "https://zenmux.ai",
            apiKey: "k",
            fetchImpl: stub(routes(PAID_DETAIL)),
        });
        assert.equal(result.report.plan?.tier, "pro");
        assert.equal(result.report.plan?.interval, "month");
        const rows = reportRows(result.report).join("\n");
        assert.ok(rows.includes("plan: pro $20.00/mo"), rows);
        assert.ok(rows.includes("5h"), rows);
        assert.ok(rows.includes("PAYG credits"), rows);
    });

    it("puts the credit total in the footer", async () => {
        const { report } = await fetchQuota({
            root: "https://zenmux.ai",
            apiKey: "k",
            fetchImpl: stub(routes(FREE_DETAIL)),
        });
        assert.equal(statusText(report), "zenmux $42.50");
        const paid = await fetchQuota({
            root: "https://zenmux.ai",
            apiKey: "k",
            fetchImpl: stub(routes(PAID_DETAIL)),
        });
        const footer = statusText(paid.report);
        // The bar is always drawn; only a colourless terminal drops the escapes.
        assert.ok(footer.includes("\u001b[32m"), footer);
        assert.match(footer, /5h .*100% 7d .*100% \$42\.50$/, footer);
    });

    it("reports no management key on 403", async () => {
        const result = await fetchQuota({
            root: "https://zenmux.ai",
            apiKey: "model-key",
            fetchImpl: (async () =>
                new Response(
                    JSON.stringify({
                        success: false,
                        message: "Invalid API key",
                    }),
                    { status: 403 },
                )) as unknown as typeof fetch,
        });
        assert.equal(result.management, false);
        assert.deepEqual(result.report.windows, []);
    });
});
