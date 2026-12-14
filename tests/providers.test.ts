import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    DEFAULT_ROOT,
    managementUrl,
    messagesBase,
    modelsUrl,
    normalizeRoot,
    responsesBase,
} from "../src/providers.ts";

describe("normalizeRoot", () => {
    it("keeps a bare root", () => {
        assert.equal(normalizeRoot("https://zenmux.ai"), "https://zenmux.ai");
        assert.equal(normalizeRoot("https://zenmux.ai/"), "https://zenmux.ai");
    });

    it("strips a pasted API path back to the root", () => {
        assert.equal(
            normalizeRoot("https://zenmux.ai/api/v1"),
            "https://zenmux.ai",
        );
        assert.equal(
            normalizeRoot("https://zenmux.ai/api/anthropic"),
            "https://zenmux.ai",
        );
    });

    it("falls back to the default on an unusable value", () => {
        assert.equal(normalizeRoot(undefined), DEFAULT_ROOT);
        assert.equal(normalizeRoot(""), DEFAULT_ROOT);
        assert.equal(normalizeRoot("not a url"), DEFAULT_ROOT);
        assert.equal(normalizeRoot("ftp://host"), DEFAULT_ROOT);
    });
});

describe("endpoints", () => {
    it("builds both surfaces from one root", () => {
        assert.equal(
            responsesBase("https://zenmux.ai"),
            "https://zenmux.ai/api/v1",
        );
        assert.equal(
            messagesBase("https://zenmux.ai"),
            "https://zenmux.ai/api/anthropic",
        );
        assert.equal(
            modelsUrl("https://zenmux.ai"),
            "https://zenmux.ai/api/v1/models",
        );
        assert.equal(
            managementUrl("https://zenmux.ai", "/payg/balance"),
            "https://zenmux.ai/api/v1/management/payg/balance",
        );
    });
});
