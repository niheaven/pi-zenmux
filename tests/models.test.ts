import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildModels, responsesCompat, toModel } from "../src/models.ts";

const CHAT = {
    id: "deepseek/deepseek-v4.1-flash",
    display_name: "DeepSeek: V4.1 Flash",
    publish_time: "2026-10-17",
    context_length: 1_000_000,
    max_tokens: 384_000,
    capabilities: { reasoning: true },
    pricings: {
        prompt: [{ value: 0.15, unit: "perMTokens" }],
        completion: [{ value: 0.6, unit: "perMTokens" }],
    },
};

describe("responsesCompat", () => {
    it("leaves prompt_cache_key on pi's auto mode", () => {
        assert.equal(responsesCompat.promptCacheKeyMode, "auto");
    });
});

describe("toModel", () => {
    it("drops the vendor prefix the picker groups by", () => {
        const model = toModel(CHAT, {
            surface: "responses",
            root: "https://x",
        });
        assert.equal(model?.name, "V4.1 Flash");
    });

    it("carries the surface api and base url", () => {
        const responses = toModel(CHAT, {
            surface: "responses",
            root: "https://zenmux.ai",
        });
        assert.equal((responses as { api?: string }).api, "openai-responses");
        assert.equal(
            (responses as { baseUrl?: string }).baseUrl,
            "https://zenmux.ai/api/v1",
        );

        const messages = toModel(CHAT, {
            surface: "messages",
            root: "https://zenmux.ai",
        });
        assert.equal((messages as { api?: string }).api, "anthropic-messages");
        assert.equal(
            (messages as { baseUrl?: string }).baseUrl,
            "https://zenmux.ai/api/anthropic",
        );
    });

    it("gives a reasoning model effort levels and a plain one none", () => {
        const thinking = toModel(CHAT, {
            surface: "responses",
            root: "https://x",
        });
        assert.ok(
            (thinking as { thinkingLevelMap?: unknown }).thinkingLevelMap,
        );

        const plain = toModel(
            { ...CHAT, capabilities: { reasoning: false } },
            { surface: "responses", root: "https://x" },
        );
        assert.equal(
            (plain as { thinkingLevelMap?: unknown }).thinkingLevelMap,
            undefined,
        );
    });

    it("leaves out a kind pi has no model type for", () => {
        const video = toModel(
            { ...CHAT, id: "kling/kling-3.0", output_modalities: ["video"] },
            { surface: "responses", root: "https://x" },
        );
        assert.equal(video, undefined);
    });
});

describe("buildModels", () => {
    it("honours an explicit id list and its order", () => {
        const entries = [
            CHAT,
            { ...CHAT, id: "b/b-model" },
            { ...CHAT, id: "c/c-model" },
        ];
        const models = buildModels(entries, {
            surface: "responses",
            root: "https://x",
            ids: ["c/c-model", "deepseek/deepseek-v4.1-flash"],
        });
        assert.deepEqual(
            models.map((model) => model.id),
            ["deepseek/deepseek-v4.1-flash", "c/c-model"],
        );
    });
});
