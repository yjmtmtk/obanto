import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

/** The folders of src/, from the bottom up. A file uses what is in its own folder and below, never above. docs/design.md says what belongs where. */
const LAYERS = ["common", "sql", "blueprint", "core", "entry", "hosts", "cli"];
/** Directly in src/, because people and other copies of Obanto know where they are: what is run, what is imported from outside, and what each installation may change. */
const TOP = ["cli.ts", "index.ts", "pages.ts", "version.ts", "wasm.d.ts"];
/** Of these everybody may ask. */
const ALL = ["version.ts", "pages.ts"];

/**
 * What a part of the core needs of a blueprint is checked where the part is, so these look up. They are all there are: one more belongs below, or the other
 * way round. Whoever takes one away takes it out here too.
 */
const UPWARDS = [
  "blueprint/blueprint.ts core/cold.ts", "blueprint/blueprint.ts core/events.ts", "blueprint/blueprint.ts core/links.ts", "blueprint/blueprint.ts core/locks.ts", "blueprint/blueprint.ts core/stacks.ts",
  "blueprint/diff.ts core/events.ts", "blueprint/diff.ts core/expiry.ts", "blueprint/diff.ts core/reads.ts", "blueprint/reach.ts core/customers.ts", "blueprint/triggers.ts core/events.ts",
];

const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((path) => path.endsWith(".ts")).map((path) => path.replaceAll("\\", "/"));
/** What a file needs to run. What it only takes the type of is gone by then, and a part may well describe what stands above it. */
const uses = new Map(files.map((path) => [path, path.includes("assets.gen") ? [] : [...readFileSync(join(SRC, path), "utf8").matchAll(/^(?:import|export) (?!type\b)(?:([^;"]*?) from )?"(\.[^"]+\.ts)"/gm)]
  .filter(([, names]) => !names?.startsWith("{") || names.replace(/[{}]/g, "").split(",").some((name) => name.trim() && !name.trim().startsWith("type ")))
  .map(([, , to]) => normalize(join(dirname(path), to!)).replaceAll("\\", "/"))]));

test("every file of src/ is in a folder, or is one of the few that stand outside", () => {
  assert.deepEqual(files.filter((path) => !path.includes("/")).sort(), TOP);
  assert.deepEqual([...new Set(files.filter((path) => path.includes("/")).map((path) => path.split("/")[0]!))].sort(), [...LAYERS].sort());
});

test("a file uses nothing of a folder above its own", () => {
  const height = (path: string) => (path.includes("/") ? LAYERS.indexOf(path.split("/")[0]!) : ALL.includes(path) ? 0 : LAYERS.length);
  const up = [...uses].flatMap(([path, all]) => all.filter((to) => height(to) > (path.includes("/") ? height(path) : LAYERS.length)).map((to) => `${path} ${to}`));
  assert.deepEqual(up.sort(), [...UPWARDS].sort());
  assert.ok([...uses.values()].flat().length > 400, "the imports were found");
});

test("what looks up is not looked for from there, so no folders need each other in a circle", () => {
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => from === to || (!seen.has(from) && (seen.add(from), (uses.get(from) ?? []).some((next) => reaches(next, to, seen))));
  assert.deepEqual(UPWARDS.filter((pair) => { const [low, high] = pair.split(" ") as [string, string]; return reaches(high, low); }), []);
});
