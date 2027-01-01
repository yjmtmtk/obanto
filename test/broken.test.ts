import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { validate } from "../src/blueprint/blueprint.ts";
import { ObantoError } from "../src/common/errors.ts";
import { STANDARD } from "../src/entry/ops.ts";
import { dice } from "./dice.ts";
import { open, refuses } from "./helpers.ts";

const TRIES = Number(process.env.BROKEN ?? 1500);
const FOLDER = new URL("../blueprints/", import.meta.url);
const WRONG = [null, true, false, 0, -1, 1e99, "", "x", "=x", "=", [], [null], {}, { a: null }, ["x"], "toString", "__proto__", ["constructor"]];

test("a blueprint with something missing or of the wrong kind is refused with where it is, and never breaks anything", () => {
  const g = dice(5);
  const all = readdirSync(FOLDER).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(new URL(f, FOLDER), "utf8")));
  const places = (o: unknown, at: string[] = []): string[][] => (o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => [[...at, k], ...places(v, [...at, k])]) : []);
  let refused = 0;
  for (let n = 0; n < TRIES; n++) {
    const bp = structuredClone(g.one(all));
    const done: string[] = [];
    for (const at of [g.one(places(bp)), g.one(places(bp))].slice(0, g.chance(0.3) ? 2 : 1)) {
      const last = at.at(-1)!;
      const inside = at.slice(0, -1).reduce((o: any, k) => o?.[k], bp);
      if (!inside || typeof inside !== "object") continue;
      if (g.chance(0.4)) delete inside[last];
      else inside[last] = g.one(WRONG);
      done.push(`${at.join(".")} := ${JSON.stringify(inside[last])}`);
    }
    try {
      validate(bp);
    } catch (e) {
      assert.ok(e instanceof ObantoError, `${done.join(" and ")}: ${(e as Error).stack}`);
      refused++;
    }
  }
  assert.ok(refused > TRIES / 4);
});

test("no action takes the name of an operation, whichever it is", () => {
  for (const { name } of STANDARD) refuses("invalid", () => open({ name: "A", collections: { a: { fields: { t: { type: "text" } } } }, actions: { [name]: { on: "a", steps: [{ set: { t: "x" } }] } } }));
});
