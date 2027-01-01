import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hear } from "../src/entry/hear.ts";
import { openDb } from "../src/hosts/node.ts";
import { call, callAndWait } from "../src/entry/ops.ts";
import { type Kept, keep, pieces } from "../src/core/rewind.ts";
import type { SqlRow } from "../src/sql/sql.ts";
import type { Actor, Data } from "../src/common/types.ts";
import { Workspace } from "../src/core/workspace.ts";
import { banto, open, owner, refuses } from "./helpers.ts";

const shop = (): Data => ({
  name: "Shop", collections: { crew: { title: "name", fields: { name: { type: "text" }, until: { type: "date" } } }, jobs: { fields: { title: { type: "text" } } } },
  roles: { helper: { of: "crew", signIn: true, where: "until == null or until >= today()", can: { jobs: "read" } }, till: { can: { jobs: true } } },
});

test("only an owner, whoever runs the workspace, and programs become members. Everybody else is a record", () => {
  const s = open(shop());
  for (const who of [owner, banto]) for (const [op, input] of [
    ["save_member", { id: "ann", role: "till" }], ["save_member", { id: "ann", role: "helper" }], ["save_member", { id: "ann", roles: ["till", "helper"] }],
    ["invite", { member: "ann", name: "Ann", role: "till" }], ["invite", { people: [{ member: "ann", name: "Ann", role: "helper" }] }],
  ] as [string, Data][]) {
    const e = refuses("refused", () => s.do(who, op, input), /owner or banto/);
    assert.match(e.hint!, /records of crew/, "and it says where people belong");
  }
  assert.match(refuses("refused", () => s.do(owner, "invite", { member: "ann" })).hint!, /records of crew/);
  assert.match(refuses("refused", () => open().do(owner, "invite", { member: "ann" })).hint!, /collection for them/);
  assert.equal(s.do(owner, "save_member", { id: "till", role: "till", kind: "agent" }).member.role, "till");
  refuses("refused", () => s.do(owner, "save_member", { id: "till", kind: "person" }), /owner or banto/);
  refuses("invalid", () => s.do(owner, "save_member", { id: "bot", role: "helper", kind: "agent" }), /records of crew/);
  for (const role of ["owner", "banto"]) assert.ok(s.do(owner, "invite", { member: `a${role}`, name: "A", role }).key);
  const mio = s.do(owner, "create", { collection: "crew", data: { name: "Mio" } }).record.id;
  assert.equal(s.do(owner, "invite", { member: mio, gives: { [mio]: ["helper"] } }).invite, "ai");
});

/** A workspace that 0.60.2 made: people among the members, with an end too, entries of when about them, some of which still wait, and requests. */
function from060(earlier = false) {
  const db = openDb(":memory:");
  for (const statement of readFileSync(new URL("from-0.60.sql", import.meta.url), "utf8").trimEnd().split(/;\n(?=CREATE |INSERT INTO ")/)) db.all(statement);
  // Before 0.42 there were none of these.
  if (earlier) for (const change of ["DROP INDEX members_turn", ...["terms", "turns_at", "invited_by"].map((column) => `ALTER TABLE members DROP COLUMN ${column}`)]) db.all(change);
  const clock = { now: new Date("2027-01-01T09:20:00.000Z") };
  const w = new Workspace(db, () => new Date(clock.now));
  return { w, clock, do: (actor: Actor, op: string, input: Data = {}) => call(w, actor, op, input) as any, lea: w.people.member("lea")! };
}

test("people from before go on as they were, and nobody has more than they had", () => {
  const s = from060();
  const { w, lea } = s;
  assert.deepEqual([lea.role, w.people.member("ben")?.roles, w.people.member("bot")?.role, w.people.member("ann")], ["lead", ["till", "lead"], "till", null]);
  assert.equal(w.people.member("kim"), null, "a role with an end is not one without");
  refuses("forbidden", () => s.do(lea, "invite", { member: "new", name: "New", role: "till" }));
  for (const id of ["lea", "kim"]) {
    assert.equal(s.do(owner, "save_member", { id, name: "K", disabled: true }).member.disabled, true);
    assert.equal(w.people.member(id), null);
  }
  s.do(owner, "save_member", { id: "kim", disabled: false });
  assert.equal(w.people.member("kim"), null);
  refuses("refused", () => s.do(owner, "save_member", { id: "kim", role: "till" }), /owner or banto/);
});

test("what happened to members and is no more stands in the way of nothing", () => {
  const s = from060();
  assert.ok(s.do(s.lea, "create", { collection: "jobs", data: { title: "a" } }).record);
  s.w.tick();
  assert.deepEqual(s.w.db.all("SELECT 1 FROM inbox WHERE state = 'waiting'"), []);
  s.clock.now = new Date("2027-01-02T03:00:01.000Z");
  s.w.tick();
  assert.equal(s.do(owner, "find", { collection: "jobs", where: "title == 'night'" }).records.length, 1, "what is due runs");
  const gone = ["roles.lead.invite", "when.bye", "when.hello"];
  const left = (notes: string[] = []) => notes.filter((n) => n.includes("is left out")).map((n) => n.split(" ")[0]).sort();
  assert.deepEqual(left(s.do(owner, "plan", { patch: { name: "B" } }).notes), gone);
  assert.deepEqual(left(s.do(owner, "apply", { patch: { name: "B" } }).notes), gone, "the next change says what went");
  assert.deepEqual(left(s.do(owner, "apply", { patch: { name: "C" } }).notes), []);
  assert.equal(s.do(owner, "apply", { revision: 1 }).revision, 4, "and it goes back to what was written then");
  refuses("invalid", () => s.do(owner, "apply", { patch: { roles: { lead: { invite: { till: 1 } } } } }), /./);
});

test("what was asked with an end before does not become a role without one", () => {
  const s = from060();
  const waiting = s.w.db.all("SELECT id, steps FROM changes WHERE state = 'waiting' ORDER BY n");
  assert.equal(waiting.length, 4);
  for (const { id, steps } of waiting) refuses("refused", () => s.do(owner, "decide", { change: id, approve: true }), String(steps).includes("terms") ? /no end any more/ : /owner or banto/);
  assert.deepEqual(s.w.db.all("SELECT id FROM members WHERE id GLOB 'w*'"), []);
});

test("it moves into a new workspace, where the old columns are left behind", () => {
  const { w } = from060();
  const tables = Object.fromEntries((w.dump(owner, {}) as { tables: string[] }).tables.map((table) => [table, (w.dump(owner, { table }) as { rows: SqlRow[] }).rows]));
  assert.ok("terms" in tables.members![0]!);
  const s = new Workspace(openDb(":memory:"));
  s.load(owner, { tables });
  assert.deepEqual([s.people.member("lea")?.role, s.people.member("kim")], ["lead", null]);
  const other = new Workspace(openDb(":memory:"));
  refuses("refused", () => other.load(owner, { tables: { ...tables, asks: [{ id: "a" }] } }), /before 0\.21/);
});

test("a trial can be made of it, and it goes back to before the old columns were there", async () => {
  const s = from060();
  const copies = new Map<string, Workspace>();
  s.w.trial.place = (token) => ({
    hear: (message) => {
      if (!copies.has(token)) copies.set(token, new Workspace(openDb(":memory:"), () => new Date(s.clock.now)));
      return hear(copies.get(token)!, message, undefined);
    },
    end: async () => void copies.delete(token),
  });
  await callAndWait(s.w, owner, "start_trial", { reason: "x" }, true);
  for (const who of [owner, s.lea]) assert.match(JSON.stringify(await callAndWait(s.w, who, "in_trial", { op: "create", input: { collection: "jobs", data: { title: "a" } } }, true)), /"record"/);

  const kept = JSON.parse(pieces(keep(s.w.db, { token: "t", at: s.clock.now.toISOString(), to: "2027-01-01T09:18:00.000Z", undo: "u" })).join("")) as Kept;
  const then = from060(true);
  then.w.eraser.afterReturn(kept);
  assert.deepEqual([then.w.people.member("lea")?.role, then.w.people.member("kim")], ["lead", null]);
});

test("one that waited since before 0.21 is not opened, rather than what was open in it being lost", () => {
  const db = openDb(":memory:");
  new Workspace(db).people.open();
  db.all("CREATE TABLE asks (id TEXT)");
  assert.match(refuses("refused", () => new Workspace(db), /before 0\.21/).hint!, /0\.60\.2/);
});
