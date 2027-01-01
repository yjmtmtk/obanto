import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openDb } from "../src/hosts/node.ts";
import { keep, pieces } from "../src/core/rewind.ts";
import { Workspace } from "../src/core/workspace.ts";
import { banto, inUse, open, owner } from "./helpers.ts";
import { B, company, sure } from "./persons.ts";

const upd = (w: any, a: any, id: string, data: any) => sure(w, a, "update", { collection: "staff", id, data });
const hire = (c: any, name: string, more: any = {}) => c.id(c.mk(owner, "staff", { name, dept: c.d1, rank: "temp", ...more }));

test("going back in time lets nobody in who was let go since", () => {
  const c = company(), { w } = c; const t = hire(c, "Mio"), b = hire(c, "Bo", { rank: "books" }), g = hire(c, "Gone");
  const keys = [t, b, g].map((m) => c.P.newKey(m, "AI", "mcp", 30).key);
  const folder = mkdtempSync(join(tmpdir(), "ppl-")), path = join(folder, "a.db"), to = w.clock.now.toISOString();
  w.db.all("VACUUM INTO ?", path); w.advance(60_000);
  upd(w, owner, t, { left: true }); upd(w, owner, b, { rank: "temp" }); w.do(owner, "delete", { collection: "staff", id: g });
  const kept = JSON.parse(pieces(keep(w.db, { token: "t", at: w.clock.now.toISOString(), to, undo: "u" })).join(""));
  const then = new Workspace(openDb(path), () => new Date(w.clock.now)); then.eraser.afterReturn(kept);
  const inNow = keys.map((k) => { try { return then.people.authenticate(k).actor.role; } catch { return null; } });
  rmSync(folder, { recursive: true, force: true });
  assert.deepEqual(inNow, [null, "temp", null]);
});
/** What the keys give after the whole workspace went back to before what happens in between. */
function returned(c: any, keys: string[], between: () => void) {
  const { w } = c, folder = mkdtempSync(join(tmpdir(), "ppl-")), path = join(folder, "a.db"), to = w.clock.now.toISOString();
  w.db.all("VACUUM INTO ?", path); w.advance(60_000); between();
  const kept = JSON.parse(pieces(keep(w.db, { token: "t", at: w.clock.now.toISOString(), to, undo: "u" })).join(""));
  const then = new Workspace(openDb(path), () => new Date(w.clock.now)); then.eraser.afterReturn(kept);
  const roles = keys.map((k) => { try { return then.people.authenticate(k).actor.role; } catch { return null; } });
  rmSync(folder, { recursive: true, force: true });
  return roles;
}
/** All rounds that follow at once. */
const round = (w: any) => { do w.workspace.tick(); while (w.workspace.busy); };
const gate = (where: string) => ({ roles: { temp: { where }, books: { where: where.replace("temp", "books") } } });
test("going back to before the roles went by what they go by now", () => {
  const bp: any = structuredClone(B); bp.collections.depts.rules = [];
  const people = () => { const c = company(bp); const ids = ["Mio", "Bo", "Gone"].map((n, i) => hire(c, n, i === 1 ? { rank: "books" } : {})); return { c, ids, keys: ids.map((m) => c.P.newKey(m, "AI", "mcp", 30).key) }; };
  // A field that did not exist yet shut somebody out.
  const a = people();
  assert.deepEqual(returned(a.c, a.keys, () => {
    a.c.w.do(owner, "apply", { patch: { collections: { staff: { fields: { barred: { type: "boolean", default: false } } } }, ...gate("rank == 'temp' and not left and not coalesce(barred, false)") } });
    upd(a.c.w, owner, a.ids[2]!, { barred: true });
  }), ["temp", "books", null]);
  // The field had another name.
  const b = people();
  assert.deepEqual(returned(b.c, b.keys, () => {
    b.c.w.do(owner, "apply", { rename: { "staff.rank": "post" }, patch: { collections: { depts: { fields: { temps: { where: "post == 'temp' and not left" } } } }, actions: { promote: { steps: [{ set: { post: "=input.to" } }] } }, roles: { ...gate("post == 'temp' and not left").roles, head: { where: "post == 'head' and not left" } } } });
    upd(b.c.w, owner, b.ids[1]!, { post: "temp" }); upd(b.c.w, owner, b.ids[2]!, { left: true });
  }), ["temp", "temp", null]);
});
test("a job gives nobody a role that others wrote down, without the owner", () => {
  const bp: any = structuredClone(B); bp.collections.staff.fields.next = { type: "text" }; bp.roles.head.can.staff.update.fields.push("next");
  bp.actions.turn = { on: "staff", steps: [{ set: { rank: "=target.next" } }] }; bp.jobs = { nightly: { at: "01:00", run: "turn", where: "next != null" } };
  const c = company(bp), { w, aoi } = c; const t = hire(c, "Mio"); const mio = c.enter(t);
  upd(w, aoi(), t, { next: "books" }); w.advance(26 * 36e5); round(w);
  assert.equal(w.do(owner, "get", { collection: "staff", id: t }).record.rank, "temp");
  const [asks] = w.do(owner, "changes", { state: "waiting" }).changes; assert.match(asks.why.join(), /gives books/);
  w.workspace.requests.decide(c.P.member("owner"), { change: asks.change, round: 1, approve: true }, "faceId"); assert.equal(mio().role, "books");
});
test("erasing what shut somebody out does not let them in again", () => {
  const c = company(), { w } = c; const t = hire(c, "Mio", { until: "2026-01-01" }), k = hire(c, "Kai"); const mio = c.enter(t), kai = c.enter(k); assert.throws(() => mio()); kai();
  w.do(owner, "apply", { patch: { collections: { staff: { erase: { when: "until < today()", wait: "1d", fields: ["until", "phone"] } } } } });
  for (let i = 0; i < 5; i++) { w.advance(864e5); round(w); }
  assert.equal(w.do(owner, "get", { collection: "staff", id: t }).record.until ?? null, null);
  assert.throws(() => mio()); kai();
});
test("moving the whole workspace takes people and their keys along", () => {
  const c = company(), { w } = c; const t = hire(c, "Mio"); const { key } = c.P.newKey(t, "AI", "mcp", 30);
  const tables = Object.fromEntries(w.do(owner, "dump").tables.map((table: string) => { const rows: any[] = []; for (let offset: any = 0; offset !== null;) { const p = w.do(owner, "dump", { table, offset }); rows.push(...p.rows); offset = p.next ?? null; } return [table, rows]; }));
  const other: any = open(); other.do(owner, "load", { tables });
  assert.equal(other.workspace.people.authenticate(key).actor.role, "temp");
});
test("other ways to write: many at once, restore, prepared, looking as somebody", () => {
  const c = company(), { w, aoi } = c; const t = hire(c, "Mio"), b = hire(c, "Bo", { rank: "books" }); c.enter(t); c.enter(b);
  const rank = (i: string) => w.do(owner, "get", { collection: "staff", id: i }).record.rank;
  const many = w.do(aoi(), "update", { collection: "staff", records: [{ id: t, data: { rank: "books" } }] });
  assert.equal(rank(t), "temp", JSON.stringify(many).slice(0, 200));
  w.do(owner, "delete", { collection: "staff", id: b });
  let back: any; try { back = w.do(aoi(), "restore", { collection: "staff", id: b }); } catch (e: any) { back = { refused: e.code }; }
  assert.equal(c.P.member(b), null, JSON.stringify(back).slice(0, 200));
  assert.equal(w.do(owner, "find", { collection: "claims", as: t }).records.length, 0);
  assert.throws(() => w.do(aoi(), "members", {})); assert.throws(() => w.do(aoi(), "issue_key", { member: t })); assert.throws(() => w.do(aoi(), "save_member", { id: t, role: "books" }));
  assert.throws(() => w.do(owner, "save_member", { id: t, role: "books" }), /is a record/);
});
test("a blueprint that gives people more asks the owner", () => {
  const c = company(), { w, ask } = c; c.enter(hire(c, "Mio"));
  for (const patch of [{ roles: { temp: { can: { claims: "read" } } } }, { roles: { temp: { where: "rank == 'temp' or rank == 'head'" } } }, { roles: { head: { can: { staff: { invite: true } } } } }, { roles: { extra: { of: "staff", signIn: true, can: { claims: "read" } } } }])
    assert.ok(ask(w.do(banto, "apply", { patch })), JSON.stringify(patch));
});
test("a formula that decides who has a role is changed by the owner only", () => {
  const bp: any = structuredClone(B); bp.collections.staff.fields.clerk = { type: "formula", expr: "rank == 'books' and not left" }; bp.roles.books.where = "clerk";
  const c = company(bp), { w, ask } = c; const t = hire(c, "Mio"), mio = c.enter(t);
  assert.ok(ask(w.do(banto, "apply", { patch: { collections: { staff: { fields: { clerk: { expr: "not left" } } } } } })));
  assert.equal(mio().role, "temp"); assert.ok(ask(upd(w, c.aoi(), t, { rank: "books" })), "also when it goes through one");
});
test("a site that speaks for customers does not reach people who sign in, nor the other way round", () => {
  const bp: any = structuredClone(B);
  bp.collections.customers = { fields: { name: { type: "text" }, gold: { type: "boolean" } } };
  bp.roles.shopper = { of: "customers", can: { customers: { read: { where: "id == actor.id" } } } };
  bp.roles.site = { for: "customers", can: { customers: { create: true, read: true, update: true } } };
  const c = company(bp), { w } = c; const t = hire(c, "Mio");
  const site = w.member("shop", "site", "agent");
  const k = c.id(c.mk(site, "customers", { name: "K" }));
  assert.equal(w.workspace.customers.behalf(site, k).role, "shopper");
  assert.throws(() => w.workspace.customers.behalf(site, t)); assert.equal(c.P.member(k), null, "no signIn, so no key");
  assert.throws(() => c.P.newKey(k, "x", "mcp", 1)); assert.throws(() => w.do(site, "invite", { member: k }));
});
test("made-up conditions: what is given without asking never holds more, on any day", () => {
  let n = 7; const R = (k: number) => (n = (n * 1103515245 + 12345) % 2147483648, Math.floor((n / 2147483648) * k));
  const pick = <T,>(l: T[]) => l[R(l.length)]!;
  const atom = (): string => pick(["a == 'x'", "a == 'y'", "b", "not b", "from <= today()", "until >= today()", "until == null", "fresh", "days(today(), until) > 3", "a == 'x' or from > today()", "late < today()", "add(from, 5, 'days') < today()"]);
  const cond = (d: number): string => d === 0 || R(3) === 0 ? atom() : R(4) === 0 ? `not (${cond(d - 1)})` : `(${cond(d - 1)}) ${pick(["and", "or"])} (${cond(d - 1)})`;
  let free = 0, asked = 0, unfit = 0, held = 0;
  for (let i = 0; i < Number(process.env.PEOPLE ?? 60); i++) {
    const grant = (x: any) => ({ of: "staff", signIn: true, ...x });
    const bp: any = { name: "r", timezone: pick(["Asia/Tokyo", "UTC"]), collections: { staff: { fields: { a: { type: "select", options: ["x", "y", "z"] }, b: { type: "boolean", default: false }, from: { type: "date" }, until: { type: "date" }, boss: { type: "boolean", default: false }, late: { type: "formula", expr: "add(until, 2, 'days')" }, fresh: { type: "formula", expr: "from >= add(today(), -7, 'days')" } } }, money: { fields: { n: { type: "number" } } } },
      roles: { head: grant({ where: "boss", can: { staff: { read: true, update: true, create: true }, money: { read: { where: "n < 10" } } } }), low: grant({ where: cond(2), can: { money: { read: { where: "n < 10" } } } }), high: grant({ where: cond(2), can: { money: "read" } }) } };
    let w: any; try { w = open(bp); } catch { unfit++; continue; } inUse(w.workspace);
    const row = () => ({ a: pick(["x", "y", "z", null]), b: !R(2), from: pick([null, "2026-12-20", "2026-12-28", "2027-01-20"]), until: pick([null, "2026-12-24", "2026-12-30", "2027-02-01"]) });
    const h = w.do(owner, "create", { collection: "staff", data: { boss: true } }).record.id, t = w.do(owner, "create", { collection: "staff", data: row() }).record.id;
    w.workspace.people.newKey(h, "h", "all", null); w.db.all("INSERT INTO keys(id,member,hash,scope,created_at) VALUES('k9',?,'h9','all','2026')", t);
    const head = { id: h, name: h, role: "head", kind: "person" } as const;
    const start = w.clock.now, high = () => [-40, -3, 0, 1, 4, 6, 9, 20, 40, 60].some((d) => { w.clock.now = new Date(start.getTime() + d * 864e5); return w.workspace.persons.who(t)?.roles?.includes("high") || w.workspace.persons.who(t)?.role === "high"; });
    let was = w.do(owner, "get", { collection: "staff", id: t }).record;
    for (let j = 0; j < 4; j++) {
      w.clock.now = start; const data = row(); const r = w.do(head, "update", { collection: "staff", id: t, data });
      if (r.record) { const text = bp.roles.high.where.replaceAll("late", "until").replaceAll("fresh", "from"); const moved = Object.entries(data).some(([k, v]) => new RegExp(`\\b${k}\\b`).test(text) && (was[k] ?? null) !== v); was = r.record; if (!moved) continue; free++; assert.ok(!high(), `${bp.roles.high.where}\n${JSON.stringify(data)}`); } else asked++;
    }
  }
  console.log(`free ${free}, high held without key check ${held}, unfit ${unfit}, asked ${asked}`); assert.ok(free > 10 && asked > 10);
});
