import assert from "node:assert/strict";
import { test } from "node:test";
import { ObantoError } from "../src/common/errors.ts";
import { compile, scope, table } from "../src/sql/expr.ts";
import { Params } from "../src/sql/sql.ts";
import type { Data } from "../src/common/types.ts";
import { dice } from "./dice.ts";
import { open, owner, refuses } from "./helpers.ts";

const TWO = { type: "select", options: ["a", "b", "c"] };
const FIELDS = {
  name: { type: "text" }, other: { type: "text" }, n: { type: "number" }, m: { type: "number" }, yes: { type: "boolean" }, day: { type: "date" }, end: { type: "date" }, at: { type: "datetime" },
  one: TWO, many: { ...TWO, multiple: true }, place: { type: "ref", to: "places" }, town: { type: "ref", to: "towns" }, places: { type: "ref", to: "places", multiple: true },
  lines: { type: "list", fields: { q: { type: "number" } } }, json: { type: "json" },
  total: { type: "formula", expr: "n + m" }, title: { type: "formula", expr: "replace(other, 'a', 'b')" }, late: { type: "formula", expr: "end > day" }, stays: { type: "rollup", from: "items", via: "parent", op: "count" }, parent: { type: "ref", to: "items" },
};
/** Records that differ in everything, with values that come up in several fields wherever they can. */
const made = () => {
  const t = open({ name: "T", timezone: "UTC", collections: { places: { fields: { name: { type: "text" } } }, towns: { fields: { name: { type: "text" } } }, items: { fields: FIELDS } } } as never, "2026-01-05T09:30:00Z");
  const add = (collection: string, data: Data) => t.do(owner, "create", { collection, data }).record.id as string;
  const places = ["b", "5", "2026-01-06", "", "1", "true", "z"].map((name) => add("places", { name }));
  const towns = ["a", "b"].map((name) => add("towns", { name }));
  const { upTo, one: from, chance } = dice(7);
  const days = ["2026-01-05", "2026-01-06", "2025-02-09", "2027-08-14"];
  const texts = ["", "1", "true", "z", "a", "b", "A", "5", "a!", "2026", "2026-01", "09:30", ...days, "2026-01-05T09:30:00.000Z", places[0]!, towns[0]!];
  const some = <T,>(list: T[]) => (chance(0.9) ? from(list) : null);
  const several = <T,>(list: T[]) => (chance(0.8) ? list.filter(() => chance(0.4)) : []);
  const numbers = [0, 1, 2, 5, -3, 2.5, 2026];
  const items: string[] = [];
  for (let i = 0; i < 400; i++) {
    t.advance(upTo(3) * 3_600_000);
    items.push(add("items", {
      name: some(texts), other: some(texts), n: some(numbers), m: some(numbers), yes: some([true, false]), day: some(days), end: some(days), at: some(days.flatMap((d) => [`${d}T00:00:00Z`, `${d}T09:30:00Z`])),
      one: some(["a", "b", "c"]), many: several(["a", "b", "c"]), place: some(places), town: some(towns), places: several(places), lines: several([{ q: 1 }, { q: 2 }]), parent: some([null, null, ...items.slice(0, 100)]),
    }));
  }
  return { t, p: places[0]! };
};

/**
 * Everything that can be put together from one field or function and one value, asked about records that differ in all of it. What comes out the same for
 * each of them says nothing about them: it was accepted, and nobody hears that it never does what it says. So it has to be refused.
 */
test("no expression is accepted that never says anything about a record", () => {
  const { t, p } = made();
  const ask = (sources: string[], strict = false) => {
    const params = new Params();
    const sqls = sources.map((source) => compile(source, scope({ blueprint: t.workspace.blueprint, params, now: new Date("2026-01-05T12:00:00Z"), row: { collection: "items", alias: "r" }, strict })));
    const sql = `SELECT ${sqls.map((one, i) => `${one} AS v${i}`).join(", ")} FROM ${table("items")} r`;
    return (sql.includes("?1") ? t.db.all(sql, params.json) : t.db.all(sql)).map((row) => sqls.map((_, i) => row[`v${i}`]));
  };
  const refused = (source: string) => {
    try {
      ask([source], true);
      return false;
    } catch (e) {
      assert.ok(e instanceof ObantoError && e.code === "invalid", `${source}: ${String(e)}`);
      return true;
    }
  };
  const values = [
    ...Object.keys(FIELDS).filter((f) => f !== "json" && f !== "parent"), "len(name)", "len(many)", "len(lines)", "len(places)", "year(day)", "month(day)", "weekday(day)", "time(at)", "date(at)", "add(day, 1, 'days')", "days(day, end)",
    "lower(name)", "last(name, 1)", "fold(name)", "abs(n)", "coalesce(n, 0)", "if(yes, 'a', 'b')", "max(n, m)", "min(day, end)", "place.name",
  ];
  const literals = ["1", "'1'", "'b'", "'zz'", "'2026-01-06'", "''", "true", "'true'", `'${p}'`];
  /** These are written in a few ways only, so all of them often come before the same text. */
  const few = new Set(["one", "place", "town", "if(yes, 'a', 'b')", "year(day)", "month(day)", "time(at)"]);
  // Nothing is wrong with what comes out the same because both sides are made of one value, because this one text is nowhere, or because no text is below an empty one.
  const words = (source: string) => new Set(source.replace(/'[^']*'/g, "").match(/\b[a-z]+\b(?!\()/g));
  const fine = (source: string, a: string, b: string) => [...words(a)].some((w) => words(b).has(w)) || /'zz'|< ''|not weekday|weekday.* </.test(source) || (few.has(a) && source.includes(" < ")) || source === "title < other" || (b === `'${p}'` && !a.startsWith("place")) || source === `place.name == '${p}'`;
  const silent: string[] = [];
  const wrongly: string[] = [];
  /** SQLite takes text for a number beside something computed, but not beside a stored one, and nobody should have to know. */
  const computed = /\btotal\b/;
  let accepted = 0;
  const same = (answers: unknown[]) => new Set(answers.filter((a) => a !== null)).size < 2;
  const check = (source: string, a: string, b = "", compares = false) => {
    if (refused(source)) {
      // What is refused has to be as useless as the refusal says: the same wherever both sides hold something.
      if (compares && !computed.test(source) && !same(ask([source, a, b]).filter((row) => !row.includes(null) && !row.includes("[]")).map((row) => row[0]))) wrongly.push(source);
      return;
    }
    accepted++;
    if (same(ask([source]).map((row) => row[0])) && !fine(source, a, b)) silent.push(source);
  };
  for (const a of values) {
    for (const b of [...literals, ...values]) if (a !== b) for (const op of ["==", "<"]) check(`${a} ${op} ${b}`, a, b, op === "==");
    for (const one of [`not ${a}`, `if(${a}, 1, 2)`, `n > 0 and ${a}`, `${a} + 1`, `-${a}`]) check(one, a);
    for (const b of ["'a'", "5", `'${p}'`, "one", "place", "name", "n"]) check(`has(${a}, ${b})`, a, b);
  }
  assert.deepEqual(wrongly, []);
  assert.deepEqual(silent, []);
  assert.ok(accepted > 300, `only ${accepted} were accepted`);
});

const LINES = { type: "list", fields: { q: { type: "number" } } };
test("the length of a list is how many there are, wherever it comes from, and an empty one is empty", () => {
  const t = open({
    name: "T", collections: { orders: {
      fields: { lines: LINES, tags: { type: "select", options: ["a", "b"], multiple: true }, note: { type: "text" }, any: { type: "json" }, n: { type: "formula", expr: "len(lines)" }, k: { type: "formula", expr: "len(tags)" }, none: { type: "formula", expr: "tags == null" }, some: { type: "formula", expr: "lines != null" }, j: { type: "formula", expr: "len(any)" }, c: { type: "formula", expr: "len(note)" } },
      rules: [{ check: "len(lines) <= 2", message: "Two lines at most" }],
    } },
    actions: { place: { input: { lines: LINES }, require: [{ check: "len(input.lines) > 0", message: "The basket is empty" }], steps: [{ create: "orders", as: "o", set: { lines: "=input.lines" } }], answer: { n: "=len(input.lines)" } } },
    inbox: { in: { verify: "github", secret: "$S", if: "len(items) == 3", run: "place", input: {} } },
  } as never);
  const add = (data: Data) => { const { n, k, none, some, j, c } = t.do(owner, "create", { collection: "orders", data }).record; return [n, k, none, some, j, c]; };
  assert.deepEqual(add({}), [0, 0, true, false, null, null]);
  assert.deepEqual(add({ lines: [], tags: [] }), [0, 0, true, false, null, null]);
  assert.deepEqual(add({ lines: [{ q: 1 }, { q: 2 }], tags: ["a"], any: [1, [2, 3], "x"], note: "[1, 2" }), [2, 1, false, true, 3, 5]);
  refuses("refused", () => add({ lines: [{ q: 1 }, { q: 2 }, { q: 3 }] }), /Two lines/);
  refuses("refused", () => t.do(owner, "place", { lines: [] }), /basket/);
  assert.equal(t.do(owner, "place", { lines: [{ q: 1 }, { q: 1 }] }).answer.n, 2);
  assert.equal(t.do(owner, "find", { collection: "orders", where: "len(lines) == 2" }).records.length, 2);
});

test("a refused expression says what to write instead, in a question as in a blueprint, and what is only missing is found missing", () => {
  const { t } = made();
  const says = (where: string, hint: RegExp) => assert.match(String(refuses("invalid", () => t.do(owner, "find", { collection: "items", where })).hint), hint, where);
  says("many == 'a'", /has\(many, value\)/);
  says("not name", /not empty\(name\)/);
  says("month(day) == 1", /'2026-01'/);
  refuses("invalid", () => t.do(owner, "summarize", { collection: "items", measures: { x: "sum(name)" } }), /name is text/);
  says("name + 'x' == 'ax'", /use &/);
  assert.equal(t.do(owner, "find", { collection: "items", where: "one == 'gone'" }).records.length, 0);
  assert.ok(t.do(owner, "find", { collection: "items", where: "year(day) == 2026 and n == '1'" }).records.length);
  const rule = (check: string) => refuses("invalid", () => t.do(owner, "apply", { patch: { collections: { items: { rules: [{ check, message: "No" }] } } } })).details as { field: string; message: string }[];
  for (const [check, hint] of [["one == 'gone'", /a, b, c/], ["name", /not empty\(name\)/], ["day != ''", /== null/], ["place == 'Tokyo'", /place\.name/], ["weekday(day) == 0", /7 is Sunday/], ["place == town", /places.*towns/]] as const) {
    const [problem] = rule(check);
    assert.equal(problem!.field, "collections.items.rules[0].check");
    assert.match(problem!.message, hint);
  }
});

test("nobody learns from a refusal what kind of field one is that they may not read", () => {
  const { t } = made();
  t.do(owner, "apply", { patch: { roles: { clerk: { can: { items: { read: { fields: ["name"] } } } } } } });
  const clerk = t.member("clerk", "clerk");
  const heard = ["many == 5", "day == 5"].map((where) => refuses("invalid", () => t.do(clerk, "find", { collection: "items", where })).message.replace(/\b(many|day)\b/g, "it"));
  assert.equal(new Set(heard).size, 1, heard.join());
});
