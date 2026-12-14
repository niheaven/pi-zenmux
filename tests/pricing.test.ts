import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toCost } from "../src/pricing.ts";

const price = (value: number, conditions?: unknown) => ({
    value,
    unit: "perMTokens",
    currency: "USD",
    conditions,
});

describe("toCost", () => {
    it("reads a flat price", () => {
        assert.deepEqual(
            toCost({
                prompt: [price(0.075)],
                completion: [price(0.3)],
                input_cache_read: [price(0.0015)],
            }),
            { input: 0.075, output: 0.3, cacheRead: 0.0015, cacheWrite: 0 },
        );
    });

    it("takes the cheapest of several unconditional upstream entries", () => {
        // deepseek/deepseek-v4.1-flash lists the same tier twice for two providers.
        assert.deepEqual(
            toCost({
                prompt: [price(0.075), price(0.15)],
                completion: [price(0.3), price(0.6)],
            }),
            { input: 0.075, output: 0.3, cacheRead: 0, cacheWrite: 0 },
        );
    });

    it("turns a context threshold into a pi tier", () => {
        const cost = toCost({
            prompt: [
                price(8, { prompt_tokens: { unit: "kTokens", gte: 0 } }),
                price(16, { prompt_tokens: { unit: "kTokens", gt: 272 } }),
            ],
            completion: [
                price(40, { prompt_tokens: { unit: "kTokens", gte: 0 } }),
                price(60, { prompt_tokens: { unit: "kTokens", gt: 272 } }),
            ],
        });
        assert.equal(cost.input, 8);
        assert.equal(cost.output, 40);
        assert.deepEqual(cost.tiers, [
            {
                input: 16,
                output: 60,
                cacheRead: 0,
                cacheWrite: 0,
                inputTokensAbove: 272_000,
            },
        ]);
    });

    it("merges two thresholds expressed as gte and gt", () => {
        const cost = toCost({
            prompt: [
                price(0.4, {
                    prompt_tokens: { unit: "kTokens", gte: 0, lte: 256 },
                }),
                price(1.2, { prompt_tokens: { unit: "kTokens", gt: 256 } }),
            ],
            completion: [
                price(1.6, {
                    prompt_tokens: { unit: "kTokens", gte: 0, lte: 256 },
                }),
                price(4.8, { prompt_tokens: { unit: "kTokens", gt: 256 } }),
            ],
            input_cache_read: [
                price(0.04, { prompt_tokens: { unit: "kTokens", gte: 0 } }),
                price(0.08, { prompt_tokens: { unit: "kTokens", gte: 0 } }),
                price(0.12, { prompt_tokens: { unit: "kTokens", gt: 256 } }),
            ],
        });
        assert.equal(cost.input, 0.4);
        assert.equal(
            cost.cacheRead,
            0.04,
            "the same threshold keeps its cheapest entry",
        );
        assert.deepEqual(cost.tiers, [
            {
                input: 1.2,
                output: 4.8,
                cacheRead: 0.12,
                cacheWrite: 0,
                inputTokensAbove: 256_000,
            },
        ]);
    });

    it("ignores prices that are not per million tokens", () => {
        const cost = toCost({
            prompt: [price(0.5)],
            completion: [{ value: 3, unit: "perSecond", currency: "USD" }],
        });
        assert.equal(cost.output, 0);
        assert.equal(cost.input, 0.5);
    });

    it("returns zero when nothing priceable is listed", () => {
        assert.deepEqual(toCost(undefined), {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
        });
        assert.deepEqual(toCost({ video: [price(0.5)] }), {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
        });
    });
});
