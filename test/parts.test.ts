import assert from "node:assert/strict";
import { test } from "node:test";
import { GUIDE } from "../src/entry/assets.gen.ts";
import { PART_MAX } from "../src/entry/parts.ts";
import { banto, open, refuses } from "./helpers.ts";

test("no guide is longer than a tool shows, and its parts together leave nothing out", () => {
  const s = open({ name: "a", collections: {} } as never);
  const read = (topic: string) => {
    const parts: string[] = [];
    for (let part = 1; ; part++) {
      const { guide } = s.do(banto, "guide", { topic, part }) as { guide: string };
      // What it says of its parts comes on top. 30,000 is where the first tools cut.
      assert.ok(guide.length < PART_MAX + 1500, `part ${part} of ${topic} has ${guide.length} characters: split its longest section`);
      parts.push(guide);
      if (!guide.includes(`Read on with part: ${part + 1}.`)) return parts;
    }
  };
  for (const topic of Object.keys((s.do(banto, "guide") as { topics: object }).topics)) read(topic);
  const parts = read("blueprint");
  assert.ok(parts.length > 1);
  const lines = new Set(parts.join("\n").split("\n"));
  assert.deepEqual(GUIDE.split("\n").filter((line) => !lines.has(line)), []);
  for (const [, name] of GUIDE.matchAll(/^## (.+)/gm)) assert.ok(parts[0]!.slice(0, 1500).includes(name!), `the first part does not say where "${name}" is`);
  assert.equal((s.do(banto, "blueprint", { guide: true }) as { guide: string }).guide, parts[0]);
  refuses("not_found", () => s.do(banto, "blueprint", { guide: true, part: parts.length + 1 }), /no part/);
});
