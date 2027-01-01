import assert from "node:assert/strict";
import { test } from "node:test";
import { rolesOf } from "../src/common/actors.ts";
import { hear } from "../src/entry/hear.ts";
import { voice } from "../src/common/messages.ts";
import { openDb } from "../src/hosts/node.ts";
import { callAndWait } from "../src/entry/ops.ts";
import { view } from "../src/entry/view.ts";
import { Workspace } from "../src/core/workspace.ts";
import { banto, inUse, open, owner, refuses } from "./helpers.ts";
import { B, company, now, sure } from "./persons.ts";

const upd = (w: any, a: any, id: string, data: any) => sure(w, a, "update", { collection: "staff", id, data });

test("a head brings in people of their own department only", async () => {
  const { w, mk, id, d1, d2, h2, aoi, useCode, ask } = company();
  const t = id(mk(aoi(), "staff", { name: "Mio", dept: d1, rank: "temp", until: "2027-01-31" }));
  assert.throws(() => mk(aoi(), "staff", { name: "X", dept: d2, rank: "temp" }));
  const made = sure(w, aoi(), "invite", { member: t });
  assert.ok(made.key, JSON.stringify(made)); assert.equal(made.name, "Mio");
  refuses("forbidden", () => sure(w, aoi(), "invite", { member: h2 }));
  const mio = (await useCode(made.key))!;
  assert.equal(await useCode(made.key), null, "the code works once");
  assert.equal(mio().role, "temp");
  assert.equal(w.do(mio(), "describe", {}).you.name, "Mio");
  assert.ok(ask(sure(w, aoi(), "invite", { member: t })), "a second way in for somebody who is in asks the owner");
  const own = w.do(mio(), "invite", {}); assert.ok(own.key, "their own next AI");
  assert.deepEqual(w.do(aoi(), "describe", {}).collections.staff.can.invite, { where: "dept.head == actor.id" }); assert.equal(w.do(mio(), "describe", {}).collections.staff.can.invite, undefined);
  w.clock.now = new Date("2027-02-01T00:00:00Z");
  assert.throws(() => mio());
  upd(w, aoi(), t, { until: "2027-06-30" }); assert.equal(mio().role, "temp", "back again");
  upd(w, aoi(), t, { left: true }); assert.throws(() => mio());
});
test("nobody gives more than they have", async () => {
  const { w, mk, id, d1, h1, aoi, useCode, ask, enter, P } = company();
  const t = id(mk(aoi(), "staff", { name: "Mio", dept: d1, rank: "temp" }));
  const mio = enter(t);
  const same = () => w.do(owner, "get", { collection: "staff", id: t }).record.rank;
  assert.ok(ask(upd(w, aoi(), t, { rank: "books" })), "stronger role"); assert.equal(same(), "temp");
  assert.ok(ask(w.do(aoi(), "promote", { id: t, to: "books" })), "through an action"); assert.equal(same(), "temp");
  assert.ok(ask(upd(w, aoi(), h1, { rank: "books" })), "for themself");
  assert.ok(ask(upd(w, aoi(), h1, { until: "2099-01-01" })), "their own end");
  refuses("forbidden", () => upd(w, mio(), t, { rank: "head" })); refuses("forbidden", () => upd(w, mio(), t, { until: null }));
  assert.ok(ask(upd(w, banto, t, { rank: "books" })), "banto asks as well"); assert.equal(same(), "temp");
  const page = view(w.workspace.requests.slip(w.do(owner, "changes", { state: "waiting" }).changes[0].change, P.member("owner")), voice("ja"));
  assert.deepEqual(page.sections[0]!.rows.map((r: any) => r.after), ["「Mio」", "books"]);
  // One who has no way in yet: nothing is given, and the invitation asks.
  const n = id(mk(aoi(), "staff", { name: "New", dept: d1, rank: "books" }));
  assert.ok(ask(sure(w, aoi(), "invite", { member: n })));
  // With a code out already, it is as if they were in.
  upd(w, aoi(), n, { rank: "temp" }); const code = sure(w, aoi(), "invite", { member: n }).key;
  assert.ok(ask(upd(w, aoi(), n, { rank: "books" })), "after the code went out");
  assert.equal((await useCode(code))!().role, "temp");
});
test("a role that is to begin later counts today", () => {
  const bp = structuredClone(B); bp.roles.books.where = `rank == 'books' and not left and ${now}`;
  const { w, mk, id, d1, aoi, ask, enter } = company(bp);
  const t = id(mk(aoi(), "staff", { name: "Mio", dept: d1, rank: "temp" })); enter(t);
  assert.ok(ask(upd(w, aoi(), t, { rank: "books", from: "2030-01-01" })));
  const old = id(mk(owner, "staff", { name: "Old", dept: d1, rank: "books", until: "2026-01-01" })); enter(old);
  assert.ok(ask(upd(w, aoi(), old, { until: null })), "one that ended comes back");
});
test("who answers", () => {
  const { w, mk, id, d1, h1, h2, aoi, P, enter } = company();
  const t = id(mk(aoi(), "staff", { name: "Mio", dept: d1, rank: "temp" })); const mio = enter(t);
  const R = w.workspace.requests, person = (i: string) => P.member(i);
  const c = id(mk(mio(), "claims", { sum: 500 })), q = w.do(mio(), "approve_claim", { id: c }).change;
  const yes = (who: string, change: string) => R.decide(person(who), { change, round: 1, approve: true }, "faceId");
  assert.throws(() => yes(h2, q)); assert.throws(() => yes(t, q)); yes(h1, q);
  assert.equal(w.do(owner, "get", { collection: "claims", id: c }).record.ok, true);
  // Somebody with approve: true in their role does not decide who gets a role.
  const b = id(mk(owner, "staff", { name: "Bo", dept: d1, rank: "books" })); enter(b);
  const g = upd(w, aoi(), t, { rank: "books" }).change; assert.throws(() => yes(b, g)); yes("owner", g);
  assert.equal(P.member(t).role, "books");
});
test("those one brought in do not decide for them, nor those who came in through them", async () => {
  const { w, mk, id, d1, h1, aoi, P, useCode } = company();
  const bring = async (by: any, name: string) => { const made = id(mk(by, "staff", { name, dept: d1, rank: "head" })); return [made, (await useCode(sure(w, by, "invite", { member: made }).key))!] as const; };
  const lead = (head: string) => w.do(owner, "update", { collection: "depts", id: d1, data: { head } });
  const refused = (made: string) => {
    lead(h1); const c = id(mk(aoi(), "claims", { sum: 5 })); lead(made);
    const r = w.do(aoi(), "approve_claim", { id: c });
    assert.throws(() => w.workspace.requests.decide(P.member(made), { change: r.change, round: 1, approve: true }, "faceId"));
    return r.change;
  };
  const [puppet, second] = await bring(aoi(), "Puppet"); refused(puppet);
  lead(puppet); const [third] = await bring(second(), "Puppet of the puppet");
  w.workspace.requests.decide(P.member("owner"), { change: refused(third), round: 1, approve: true }, "faceId");
  // Whom the owner let in is known, also when somebody else wrote their record.
  lead(h1); const known = id(mk(aoi(), "staff", { name: "Known", dept: d1, rank: "head" })); await useCode(sure(w, owner, "invite", { member: known }).key);
  const c = id(mk(aoi(), "claims", { sum: 6 })); lead(known);
  w.workspace.requests.decide(P.member(known), { change: w.do(aoi(), "approve_claim", { id: c }).change, round: 1, approve: true }, "faceId");
});
test("roles go by the record itself", () => {
  const bp = structuredClone(B); bp.roles.head.where = "dept.head == id";
  assert.throws(() => open(bp));
  const two = structuredClone(B); two.collections.staff.fields.runs = { type: "rollup", from: "depts", via: "head", op: "count" }; two.roles.head.where = "runs > 0";
  assert.throws(() => open(two));
});
test("purge, delete, undo", () => {
  const { w, mk, id, d1, aoi, enter } = company();
  const t = id(mk(aoi(), "staff", { name: "Mio", dept: d1, rank: "temp" })); const mio = enter(t); mio();
  const del = w.do(aoi(), "delete", { collection: "staff", id: t }); assert.throws(() => mio());
  sure(w, owner, "undo", { change: del.change ?? del.tx }); mio();
  w.do(owner, "delete", { collection: "staff", id: t }); w.do(owner, "purge", { collection: "staff", id: t });
  assert.equal(w.db.all("SELECT count(*) n FROM keys WHERE member = ?", t)[0].n, 0);
  assert.ok(w.do(owner, "members", {}).people.every((p: any) => p.id !== t));
});
test("nobody is warned of what asks the owner anyway", () => {
  const bp = structuredClone(B); bp.roles.head.can.staff.update.fields.push("dept");
  const { w } = company(bp);
  assert.doesNotMatch(JSON.stringify(w.do(owner, "plan", { patch: { description: "x" } })), /decides who has the role/);
});
test("notices to a role and to a person", () => {
  const { P, h1 } = company();
  assert.deepEqual(P.among([], ["head"]).length, 2); assert.deepEqual(P.among([h1], []).length, 1);
});

test("after a purge nothing says who somebody was", () => {
  const c = company(), { w } = c; const t = c.id(c.mk(owner, "staff", { name: "Zyxwvu", dept: c.d1, rank: "temp", phone: "0900-777" })); const me = c.enter(t);
  assert.equal(w.do(me(), "describe", {}).you.name, "Zyxwvu"); const made = sure(w, owner, "invite", { member: t }); void made;
  const head = sure(w, c.aoi(), "invite", { member: c.id(c.mk(c.aoi(), "staff", { name: "New", dept: c.d1, rank: "temp" })) }); assert.equal(head.name, "New");
  const cl = c.id(c.mk(me(), "claims", { sum: 1 })), cl2 = c.id(c.mk(me(), "claims", { sum: 2 })); w.do(me(), "approve_claim", { id: cl2 }); const q = w.do(me(), "approve_claim", { id: cl, reason: "please" }).change;
  w.workspace.requests.decide(c.P.member(c.h1), { change: q, round: 1, approve: true }, "faceId");
  // Roles that the owner was asked about, one decided and one still waiting, and an invitation that waits.
  const more = w.do(c.aoi(), "update", { collection: "staff", id: t, data: { rank: "books" } }).change; w.workspace.requests.decide(c.P.member("owner"), { change: more, round: 1, approve: true }, "faceId");
  sure(w, owner, "update", { collection: "staff", id: t, data: { rank: "temp" } }); w.do(c.aoi(), "update", { collection: "staff", id: t, data: { rank: "books" } }); sure(w, c.aoi(), "invite", { member: t, device: true });
  w.workspace.people.speaks(t, "ja");
  for (const x of [cl, cl2]) w.do(owner, "delete", { collection: "claims", id: x });
  w.do(owner, "delete", { collection: "staff", id: t }); w.do(owner, "purge", { collection: "staff", id: t });
  for (const { name } of w.db.all("SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL%'")) for (const r of w.db.all(`SELECT * FROM "${name}"`)) assert.ok(!/Zyxwvu|0900-777/i.test(JSON.stringify(r, (_, v) => (v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : v))), `${name}: ${JSON.stringify(r).slice(0, 300)}`);
  assert.equal(w.do(owner, "changes", {}).changes.length > 0, true);
});

test("in a copy people stand as they stand in the real one, and giving rights there changes nothing outside", async () => {
  const c = company(), { w } = c, copies = new Map<string, any>(); const t = c.id(c.mk(owner, "staff", { name: "Mio", dept: c.d1, rank: "temp" })); const me = c.enter(t);
  w.workspace.trial.place = (token: string) => ({ hear: async (m: string) => { let x = copies.get(token); if (!x) { if (JSON.parse(m).do !== "begin") return '{"gone":true}'; x = { workspace: new Workspace(openDb(":memory:"), () => new Date(w.clock.now)) }; copies.set(token, x); } return hear(x.workspace, m, undefined); }, end: async () => void copies.delete(token) });
  const run = async (a: any, op: string, input: any = {}) => (await callAndWait(w.workspace, a, op, input, true)) as any;
  await run(owner, "start_trial", { reason: "x" }); const inside = async (a: any, op: string, input: any) => (await run(a, "in_trial", { op, input })).answer;
  const look = await inside(me(), "find", { collection: "staff" }); assert.deepEqual(look.records.map((r: any) => r.name), ["Mio"]);
  const r = await inside(me(), "update", { collection: "staff", id: t, data: { phone: "1" } }); assert.ok(r.record);
  await inside(owner, "update", { collection: "staff", id: t, data: { rank: "books" } });
  const roles = await inside(me(), "describe", {}); assert.ok(["temp", "books"].includes(roles.you.role)); console.log("in the copy:", roles.you.role); assert.equal(c.P.member(t).role, "temp");
});
test("the owner's own record gives nobody the way in of the owner", () => {
  const c = company(), { w, aoi } = c; const o = c.id(c.mk(owner, "staff", { name: "Boss", dept: c.d1, rank: "temp" }));
  // The owner is known by their record from now on, as migrate.ts does it.
  for (const t of ["keys", "passkeys"]) w.db.all(`UPDATE ${t} SET member = ? WHERE member = 'owner'`, o); w.db.all("UPDATE members SET id = ? WHERE id = 'owner'", o);
  const me: any = { id: o, name: "Boss", role: "owner", kind: "person" }; assert.equal(c.P.member(o).role, "owner");
  assert.throws(() => sure(w, aoi(), "invite", { member: o }));
  w.do(aoi(), "update", { collection: "staff", id: o, data: { left: true } }); w.do(aoi(), "delete", { collection: "staff", id: o }); assert.equal(c.P.member(o).role, "owner", "nobody shuts the owner out");
  w.do(me, "purge", { collection: "staff", id: o }); assert.ok(w.db.all("SELECT 1 FROM passkeys WHERE member = ?", o).length, "the owner keeps their device"); assert.equal(c.P.member(o).role, "owner");
});

test("a customer orders through an AI of their own", () => {
  const w: any = open({ name: "Shop", collections: { customers: { title: "name", fields: { name: { type: "text" }, member: { type: "boolean", default: false } } }, orders: { fields: { who: { type: "ref", to: "customers", default: "=actor.id" }, n: { type: "number", min: 1 } } } },
    roles: { buyer: { of: "customers", signIn: true, spokenFor: true, where: "member", can: { customers: { read: { where: "id == actor.id" } }, orders: { read: { where: "who == actor.id" }, create: { where: "who == actor.id" } } } }, site: { for: "customers", can: { customers: true } } } } as any); inUse(w.workspace);
  const a = w.do(owner, "create", { collection: "customers", data: { name: "A", member: true } }).record.id, b = w.do(owner, "create", { collection: "customers", data: { name: "B", member: true } }).record.id;
  const P = w.workspace.people, me = { ...P.authenticate(P.newKey(a, "AI", "mcp", 30).key).actor, kind: "agent" };
  assert.ok(w.do(me, "create", { collection: "orders", data: { n: 2 } }).record); w.do(owner, "create", { collection: "orders", data: { who: b, n: 1 } });
  assert.equal(w.do(me, "find", { collection: "orders" }).records.length, 1); assert.throws(() => w.do(me, "create", { collection: "orders", data: { who: b, n: 1 } })); assert.deepEqual(w.do(me, "find", { collection: "customers" }).records.map((r: any) => r.name), ["A"]);
  assert.equal(w.workspace.customers.behalf(w.member("shop", "site", "agent"), a).role, "buyer", "a site may still speak for them");
});

test("a site acts for customers, and never as somebody who works here, though both stand in one list", () => {
  const people = { title: "name", fields: { name: { type: "text" }, rank: { type: "select", options: ["guest", "lead"], default: "guest" } } };
  const roles = { guest: { of: "people", can: { people: { read: { where: "id == actor.id" } } } }, lead: { of: "people", signIn: true, where: "rank == 'lead'", can: { people: true, books: { read: true, create: { ask: true } } } }, site: { for: "people" } };
  const w: any = open({ name: "Club", collections: { people, books: { fields: { sum: { type: "number" } } } }, roles } as any);
  const web = w.member("web", "site", "agent");
  const add = (rank: string) => sure(w, owner, "create", { collection: "people", data: { name: rank, rank } }).record.id;
  const [guest, lead] = [add("guest"), add("lead")];
  inUse(w.workspace);
  const as = (id: string) => w.workspace.customers.behalf(web, id);
  assert.deepEqual([as(guest), as(lead)].map(rolesOf), [["guest"], ["guest"]]);
  refuses("forbidden", () => w.do(as(lead), "create", { collection: "books", data: { sum: 1 } }));
  assert.deepEqual(w.workspace.people.member(lead).role, "lead", "they themselves come in as before");

  const patch = (change: any) => w.do(banto, "apply", { patch: { roles: change } });
  assert.equal(patch({ lead: { spokenFor: true } }).state, "waiting", "the owner is asked");
  assert.equal(patch({ lead: { signIn: null } }).state, "waiting", "and when it gets there by another way");
  refuses("invalid", () => patch({ guest: { spokenFor: true } }));
  assert.match(JSON.stringify(w.do(banto, "plan", { patch: { roles: { guest: null } } }).notes), /site speaks for nobody/);

  // What waited since a site could still do so is held to what it can do now.
  w.do(owner, "apply", { patch: { roles: { lead: { spokenFor: true } } } });
  const asked = w.do(as(lead), "create", { collection: "books", data: { sum: 1 } });
  assert.equal(asked.state, "waiting");
  assert.notEqual(patch({ lead: { spokenFor: null } }).state, "waiting");
  assert.throws(() => w.do(owner, "decide", { change: asked.change, approve: true }));
  assert.equal(w.do(owner, "find", { collection: "books" }).records.length, 0);

  // To look as somebody works for those who sign in too, by either way to name them.
  assert.equal(w.do(owner, "describe", { as: `people/${guest}` }).seenAs.role, "guest");
  patch({ guest: { where: "rank == 'guest'" } });
  for (const who of [lead, `people/${lead}`]) assert.equal(w.do(owner, "describe", { as: who }).seenAs.role, "lead");
});

const copy = (): any => structuredClone(B);
const made = (bp: any) => { try { return company(bp); } catch (e: any) { throw new Error(JSON.stringify(e.toJSON?.() ?? { ...e })); } };
const rank = (c: any, id: string) => c.w.do(owner, "get", { collection: "staff", id }).record.rank;
test("a total that moves gives nobody a role unasked", () => {
  const bp = copy(); bp.collections.depts.fields.next = { type: "ref", to: "staff" }; bp.collections.depts.fields.to = { type: "text" };
  bp.when = { lift: { on: "depts.update", if: "temps > before.temps and next != null", run: "promote", id: "=next", input: { to: "=to" } } };
  const c = made(bp), { w, aoi } = c; const t = c.id(c.mk(owner, "staff", { name: "Mio", dept: c.d2, rank: "temp" })); const mio = c.enter(t);
  const set = (to: string) => w.do(owner, "update", { collection: "depts", id: c.d1, data: { next: t, to } });
  set("books"); const r = c.mk(aoi(), "staff", { name: "New", dept: c.d1, rank: "temp" });
  assert.ok(c.ask(r), JSON.stringify(r).slice(0, 300)); assert.equal(rank(c, t), "temp"); assert.equal(mio().role, "temp");
  set("books"); const fresh = { collection: "staff", data: { name: "New", dept: c.d1, rank: "temp" } };
  refuses("refused", () => w.do(owner, "create", fresh)); assert.equal(rank(c, t), "temp", "the owner hears of it first");
  assert.ok(sure(w, owner, "create", fresh).record); assert.equal(rank(c, t), "books");
  assert.equal(mio().role, "books");
});
test("a role that goes by fold() or last() of the record", () => {
  const bp = copy(); bp.roles.temp.where = "fold(rank) == fold('TEMP') and not left and last(coalesce(phone, '0'), 1) == '0'";
  bp.roles.head.can.staff.update.fields.push("phone");
  const c = made(bp), { w, aoi } = c; const t = c.id(c.mk(owner, "staff", { name: "Mio", dept: c.d1, rank: "temp" })); const mio = c.enter(t);
  assert.equal(mio().role, "temp"); assert.deepEqual(w.workspace.persons.having(["temp"]), [t]);
  const own = w.do(mio(), "update", { collection: "staff", id: t, data: { phone: "090-20" } }); assert.ok(c.ask(own), "what decides one's own role asks");
  w.do(aoi(), "update", { collection: "staff", id: t, data: { phone: "1" } }); assert.throws(() => mio());
  sure(w, aoi(), "update", { collection: "staff", id: t, data: { phone: "10" } }); assert.equal(mio().role, "temp");
});
test("everything that goes out is heard of people who are records too", () => {
  const bp = copy(); bp.collections.log = { fields: { from: { type: "text" }, by: { type: "text" } } }; bp.actions.jot = { input: { from: { type: "text" } }, steps: [{ create: "log", set: { from: "=input.from", by: "=actor.id" } }] };
  bp.when = { out: { on: "*.export", run: "jot", input: { from: "=happened.from" } } };
  const c = made(bp), { w, aoi } = c; w.workspace.stacks.reaching(() => w.workspace.events.exporting(aoi(), { collection: "staff" }, { link: true }));
  assert.deepEqual(w.do(owner, "find", { collection: "log" }).records.map((r: any) => [r.from, r.by]), [["staff", c.h1]]);
});
