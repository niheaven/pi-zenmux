import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    DEFAULT_MAX_AGE_MONTHS,
    familyKey,
    familyStem,
    kindOf,
    pruned,
    supersedes,
} from "../src/catalog.ts";

const at = (
    id: string,
    publish_time: string,
    output = ["text"],
    input = ["text"],
) => ({
    id,
    publish_time,
    output_modalities: output,
    input_modalities: input,
});

describe("familyStem", () => {
    it("flattens versions and drops a snapshot tail", () => {
        assert.equal(familyStem("deepseek-v4.1-flash"), "deepseek-v#-flash");
        assert.equal(familyStem("deepseek-v4-flash"), "deepseek-v#-flash");
        assert.equal(familyStem("qwen3.8-max-0902"), "qwen#-max");
        assert.equal(familyStem("glm-5.4"), "glm-#");
    });

    it("keeps meaning-bearing suffixes apart", () => {
        assert.notEqual(familyStem("gpt-5.4"), familyStem("gpt-5.4-mini"));
        assert.notEqual(
            familyStem("minimax-m4"),
            familyStem("minimax-m4-highspeed"),
        );
    });
});

describe("kindOf", () => {
    it("reads the output modality", () => {
        assert.equal(kindOf(at("a/b", "2026-01-01")), "chat");
        assert.equal(kindOf(at("a/b", "2026-01-01", ["image"])), "image");
        assert.equal(kindOf(at("a/b", "2026-01-01", ["video"])), "video");
        assert.equal(kindOf(at("a/b", "2026-01-01", ["speech"])), "speech");
        assert.equal(
            kindOf(at("a/b", "2026-01-01", ["embeddings"])),
            "embedding",
        );
    });

    it("treats audio-only input that answers in text as transcription", () => {
        assert.equal(
            kindOf(at("a/b", "2026-01-01", ["text"], ["audio"])),
            "transcription",
        );
        assert.equal(
            kindOf(at("a/b", "2026-01-01", ["text"], ["audio", "text"])),
            "chat",
        );
    });

    it("falls back to chat when decisions ride beside text", () => {
        assert.equal(
            kindOf(at("a/b", "2026-01-01", ["text", "decisions"])),
            "chat",
        );
        assert.equal(
            kindOf(at("a/b", "2026-01-01", ["decisions"])),
            "decision",
        );
    });
});

describe("pruned", () => {
    const now = Date.parse("2026-12-13T00:00:00Z");

    it("keeps only the newest member of a family", () => {
        const dropped = pruned(
            [
                at("deepseek/deepseek-v4-flash", "2026-07-31"),
                at("deepseek/deepseek-v4.1-flash", "2026-10-17"),
            ],
            { now, maxAgeMonths: {} },
        );
        assert.deepEqual([...dropped], ["deepseek/deepseek-v4-flash"]);
    });

    it("keeps every family member when merging is off", () => {
        const entries = [
            at("deepseek/deepseek-v4-flash", "2026-07-31"),
            at("deepseek/deepseek-v4.1-flash", "2026-10-17"),
        ];
        assert.equal(
            pruned(entries, { now, maxAgeMonths: {}, mergeFamilies: false })
                .size,
            0,
        );
    });

    it("still applies the age limit with merging off", () => {
        const dropped = pruned(
            [
                at("deepseek/deepseek-v4-flash", "2026-07-31"),
                at("openai/gpt-4.1", "2025-04-14"),
            ],
            { now, maxAgeMonths: { chat: 12 }, mergeFamilies: false },
        );
        assert.deepEqual([...dropped], ["openai/gpt-4.1"]);
    });

    it("prefers the rolling id over its snapshot on one date", () => {
        const dropped = pruned(
            [
                at("qwen/qwen3.8-max-0902", "2026-09-02"),
                at("qwen/qwen3.8-max", "2026-09-01"),
            ],
            { now, maxAgeMonths: {} },
        );
        assert.deepEqual([...dropped], ["qwen/qwen3.8-max"]);
        const sameDate = pruned(
            [
                at("qwen/qwen3.8-max-0902", "2026-09-02"),
                at("qwen/qwen3.8-max", "2026-09-02"),
            ],
            { now, maxAgeMonths: {} },
        );
        assert.deepEqual([...sameDate], ["qwen/qwen3.8-max-0902"]);
    });

    it("applies an age limit only to the kinds listed", () => {
        const entries = [
            at("openai/gpt-4.1", "2025-04-14"),
            at("klingai/kling-3.0", "2025-04-14", ["video"]),
            at("openai/gpt-5.5", "2026-11-01"),
        ];
        const dropped = pruned(entries, { now, maxAgeMonths: { chat: 12 } });
        assert.ok(dropped.has("openai/gpt-4.1"));
        assert.ok(!dropped.has("klingai/kling-3.0"));
    });

    it("keeps a one-member family of an unbounded kind whatever its age", () => {
        const entries = [
            at("openai/text-embedding-3-small", "2024-01-01", ["embeddings"]),
        ];
        assert.equal(
            pruned(entries, { now, maxAgeMonths: DEFAULT_MAX_AGE_MONTHS }).size,
            0,
        );
    });

    it("defaults to a 12-month chat limit", () => {
        assert.equal(DEFAULT_MAX_AGE_MONTHS.chat, 12);
        const dropped = pruned([at("openai/gpt-4.1", "2025-04-14")], { now });
        assert.ok(dropped.has("openai/gpt-4.1"));
    });
});

describe("supersedes", () => {
    it("compares dates then the tail", () => {
        assert.ok(
            supersedes(at("a/b-0902", "2026-09-02"), at("a/b", "2026-09-01")),
        );
        assert.ok(
            supersedes(at("a/b", "2026-09-02"), at("a/b-0902", "2026-09-02")),
        );
        assert.ok(
            !supersedes(at("a/b-0902", "2026-09-02"), at("a/b", "2026-09-02")),
        );
    });
});

describe("familyKey", () => {
    it("separates kinds and vendors", () => {
        assert.notEqual(
            familyKey(at("a/b", "2026-01-01")),
            familyKey(at("a/b", "2026-01-01", ["video"])),
        );
        assert.notEqual(
            familyKey(at("a/b", "2026-01-01")),
            familyKey(at("c/b", "2026-01-01")),
        );
    });
});
