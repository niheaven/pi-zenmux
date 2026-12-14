import assert from "node:assert/strict";
import test from "node:test";
import { showPanel } from "../src/panel.ts";

test("prints the lines when there is no TUI", async () => {
    const seen: string[] = [];
    const ctx = {
        hasUI: false,
        ui: { notify: (text: string) => seen.push(text) },
    } as unknown as Parameters<typeof showPanel>[0];
    await showPanel(ctx, { title: "Quota", lines: ["one", "two"] });
    assert.deepEqual(seen, ["Quota\none\ntwo"]);
});
