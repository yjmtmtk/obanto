import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { validate } from "../src/blueprint/blueprint.ts";
import { handle } from "../src/entry/http.ts";
import { PUBLIC } from "../src/common/actors.ts";
import type { Actor, Blueprint, Data } from "../src/common/types.ts";
import { banto, open, owner, preset, refuses } from "./helpers.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const JAPANESE = /[\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fff]/;

test("presets come in English and Japanese, and do the same", () => {
  const names = readdirSync(new URL("../blueprints", import.meta.url)).filter((n) => n.endsWith(".json"));
  assert.deepEqual(names, readdirSync(new URL("../blueprints/ja", import.meta.url)));
  for (const name of names) {
    const [en, ja] = [`blueprints/${name}`, `blueprints/ja/${name}`].map((p) => validate(JSON.parse(read(p))));
    assert.equal(JAPANESE.test(JSON.stringify(en)), false, name);
    const shape = (bp: Blueprint) => JSON.stringify([
      Object.entries(bp.collections).map(([n, c]) => [n, Object.entries(c.fields).map(([f, d]) => [f, d.type])]),
      Object.entries(bp.actions ?? {}).map(([n, a]) => [n, a.steps.length, a.require?.length]), Object.keys(bp.roles ?? {}),
    ]);
    assert.equal(shape(en!), shape(ja!), name);
  }
});

test("a visitor reads what is wrong with a form in their language; programs always get English", () => {
  const t = open(preset("news"));
  const send = (actor: Actor) => refuses("invalid", () => t.do(actor, "create", { collection: "inquiries", data: { name: "x".repeat(81), message: "hi" } })).message;
  assert.equal(send({ ...PUBLIC, lang: "ja" }), "作成できません（お名前: 80 文字までです（いま 81 文字） / メール: 入れてください）");
  assert.equal(send({ ...PUBLIC, lang: "de" }), "Cannot create (お名前: can have at most 80 characters (this has 81) / メール: is required)");
  assert.equal(send({ ...banto, lang: "ja" }), send(owner));
  const visitor: Actor = { ...PUBLIC, lang: "ja", origin: "1.2.3.4" };
  for (let i = 0; i < 10; i++) t.do(visitor, "create", { collection: "inquiries", data: { name: "x", email: "a@b.c", message: "hi" } });
  refuses("too_many", () => t.do(visitor, "create", { collection: "inquiries", data: { name: "x", email: "a@b.c", message: "hi" } }), /秒後にもう一度/);
});

test("what AIs and programs read is in English", () => {
  const t = open();
  const seen = JSON.stringify([t.do({ ...owner, name: "Owner" }, "describe"), t.do(owner, "members")]);
  assert.equal(JAPANESE.test(seen), false, seen);
  // Words for people are in messages.ts. csv.ts knows how people write yes and no, and fold.ts the ways to write the same name.
  const people = /(^|\/)(messages|csv|fold|assets\.gen)\.ts$/;
  for (const path of readdirSync(new URL("../src", import.meta.url), { recursive: true }) as string[])
    if (path.endsWith(".ts") && !people.test(path)) assert.equal(JAPANESE.test(read(`src/${path}`)), false, path);
});

test("whoever sends for somebody hears each refusal in the language of that person, beside each field and in all", async () => {
  const pair = { type: "list", fields: { q: { type: "number", required: true } } };
  const fields = {
    text: { type: "text", maxLength: 3, pattern: "[a-z]*", label: "ことば" }, body: { type: "markdown", maxLength: 3 }, n: { type: "number", min: 1, max: 5, integer: true }, yes: { type: "boolean" }, day: { type: "date" }, at: { type: "datetime" },
    one: { type: "select", options: ["in", "out"], labels: { in: "入", out: "出" } }, many: { type: "select", options: ["in"], labels: { in: "入" }, multiple: true }, who: { type: "ref", to: "people" }, member: { type: "member" }, file: { type: "file", accept: ["image/*"] }, lines: pair, json: { type: "json" },
    sum: { type: "formula", expr: "n + 1" }, found: { type: "ref", to: "people", match: "name == this.text" }, need: { type: "text", required: true }, code: { type: "text", unique: true },
  };
  const all = { things: { read: true, create: true, update: true, delete: true }, people: { read: true, delete: true } };
  const t = open({
    name: "T", collections: {
      people: { fields: { name: { type: "text" } } },
      things: { label: "もの", fields, rules: [{ check: "text != 'no'", message: "それはできません" }] },
      settings: { label: "設定", single: true, fields: { a: { type: "text" } } },
      bills: { label: "請求書", fields: { shut: { type: "boolean" }, a: { type: "text" } }, lock: { when: "shut" } },
    },
    actions: { put: { input: { n: { type: "number", required: true, label: "数" } }, steps: [{ create: "things", set: { need: "a", n: "=input.n" } }] } },
    roles: { public: { can: { ...all, settings: true, bills: true }, run: { put: true } }, guest: { of: "people", can: { ...all, settings: true, bills: true }, run: { put: true } }, site: { for: "people", can: { ...all, settings: true, bills: true }, run: { put: true } } },
  } as unknown as Blueprint);
  t.do(owner, "save_member", { id: "site", name: "Site", role: "site", kind: "agent" });
  const { key } = t.workspace.people.newKey("site", "server of the site", "all", null);
  const [guest, used] = ["G", "U"].map((name) => t.do(owner, "create", { collection: "people", data: { name } }).record.id as string) as [string, string];
  t.do(owner, "create", { collection: "things", data: { need: "a", code: "taken", who: used } });
  t.do(owner, "create", { collection: "settings", data: {} });
  const bill = t.do(owner, "create", { collection: "bills", data: { shut: true } }).record.id;
  t.workspace.shelf.add(owner, { id: "file_a", name: "a.txt", type: "text/plain", size: 3 });

  const thing = (data: Data) => ["create", { collection: "things", data: { need: "a", ...data } }] as const;
  const wrong: (readonly [string, Data])[] = [
    ...Object.keys(fields).flatMap((name) => [5.5, 0, 9, "toolong", "A", true, [], [1], ["x"], [{}], { a: 1 }, "x".repeat(200_001)].map((value) => thing({ [name]: value }))),
    thing({ gone: 1 }), thing({ need: null }), thing({ code: "taken" }), thing({ text: "no" }), thing({ file: "file_a" }), thing({ who: "no" }), thing({ n: "x", day: "x", yes: "x", one: "x" }),
    ["put", {}], ["put", { n: "x" }], ["create", { collection: "settings", data: {} }], ["update", { collection: "bills", id: bill, data: { a: "x" } }], ["delete", { collection: "people", id: used }],
  ];
  const ask = async (op: string, body: Data, as: Data) => {
    const res = await handle(new Request(`https://x.example/api/${op}`, { method: "POST", headers: { "Content-Type": "application/json", ...as }, body: JSON.stringify(body) }), { workspace: t.workspace, blobs: null, origin: "1.1.1.1" });
    return { status: res.status, ...((await res.json()) as { error?: { message: string; text?: string; details?: { field: string; message: string; text?: string }[] } }) };
  };
  const heard = new Set<string>();
  let refused = 0;
  for (const [op, body] of wrong) {
    t.advance(60_000);
    const answers = [];
    for (const who of [{ Authorization: `Bearer ${key}` }, { Authorization: `Bearer ${key}`, "Obanto-For": guest }, {}]) answers.push(await ask(op, body, { "Accept-Language": "ja", ...who }));
    const [site, customer, visitor] = answers.map(({ error, status }) => error && { status, text: error.text, details: error.details?.map(({ field, text }) => [field, text]) });
    if (!site) continue;
    refused++;
    const of = JSON.stringify(body).slice(0, 100);
    assert.deepEqual(customer, site, of);
    // Whoever has no key hears nothing of what stands behind a refusal by a rule.
    assert.deepEqual(visitor, site, of);
    for (const text of [site.text, ...(site.details ?? []).map(([, text]) => text)]) {
      assert.match(String(text), JAPANESE, of);
      assert.doesNotMatch(String(text), /これを作った人|must|cannot|required/, `${of} is told as nobody's fault: ${text}`);
      heard.add(String(text));
    }
    // What programs read stays in English, and says how the same thing is written.
    const { error } = await ask(op, body, { Authorization: `Bearer ${key}` });
    assert.equal(error!.text, undefined);
    assert.deepEqual(Object.keys(error!.details?.[0] ?? { field: 1, message: 1 }), ["field", "message"]);
    assert.equal(error!.message, answers[0]!.error!.message);
  }
  assert.ok(refused > 80, `${refused}`);
  for (const word of ["作成できません（n: 数で入れてください / day: 2026-12-23 のような日付で入れてください / yes: true か falseで入れてください）", "それはできません"]) assert.ok(heard.has(word), `${word} is not among ${[...heard].join("\n").slice(0, 300)}`);
  assert.ok([...heard].some((text) => text.includes("入 / 出")));
});

test("every link from one document to a heading of another, or of its own, finds it", () => {
  const root = new URL("../", import.meta.url);
  const docs = ["README.md", "README.ja.md", "CHANGELOG.md", ...(readdirSync(new URL("docs/", root), { recursive: true }) as string[]).filter((name) => name.endsWith(".md")).map((name) => `docs/${name.replaceAll("\\", "/")}`)];
  // As GitHub makes them out of the words.
  const slug = (words: string) => words.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\p{Pc} -]/gu, "").replaceAll(" ", "-");
  const text = (path: string) => readFileSync(new URL(path, root), "utf8").replace(/^```[\s\S]*?^```/gm, "");
  const headings = new Map(docs.map((path) => [path, new Set([...text(path).matchAll(/^#{1,6} (.+)$/gm)].map(([, words]) => slug(words!)))]));
  let found = 0;
  const lost = docs.flatMap((path) => [...text(path).replace(/`[^`\n]*`/g, "").matchAll(/\]\(([^)#\s:]*)#([^)\s]+)\)/g)].flatMap(([, file, id]) => {
    const to = file ? new URL(file, new URL(path, root)).href.slice(root.href.length) : path;
    found++;
    return headings.get(to)?.has(decodeURIComponent(id!)) === false || (to.endsWith(".md") && !headings.has(to)) ? [`${path}: ${file}#${id}`] : [];
  }));
  assert.deepEqual(lost, []);
  assert.ok(found > 50, `only ${found} links were looked at`);
});
