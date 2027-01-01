import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../src/node.ts";
import type { SqlRow } from "../src/sql.ts";
import type { Data } from "../src/types.ts";
import { Workspace } from "../src/workspace.ts";
import { banto, inUse, joined, open, owner, refuses } from "./helpers.ts";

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

/** A workspace as 0.60 left it: people among the members, with an end and with whoever brought them in. */
function from060() {
  const db = openDb(":memory:");
  const before = new Workspace(db);
  before.people.open();
  const bp = { ...shop(), roles: { ...(shop().roles as Data), lead: { can: { jobs: true }, invite: { till: 3 } } }, when: { hello: { on: "member.join", run: "jot" } }, actions: { jot: { steps: [{ create: "jobs", set: { title: "x" } }] } } };
  db.all("INSERT INTO blueprints(rev,at,by,body) VALUES(1,'2026-12-01T00:00:00.000Z','owner',?)", JSON.stringify(bp));
  for (const column of ["terms", "turns_at", "invited_by"]) db.all(`ALTER TABLE members ADD COLUMN ${column} TEXT`);
  const w = new Workspace(db);
  joined(w, "lea", "lead");
  joined(w, "ben", ["till", "lead"]);
  joined(w, "kim", "till");
  db.all("UPDATE members SET role = '', terms = '[[\"till\",null,\"2099-01-01T00:00:00.000Z\"]]', turns_at = '2026-12-02T00:00:00.000Z', invited_by = 'lea' WHERE id = 'kim'");
  return w;
}

test("people from before go on as they were, and nobody has more than they had", () => {
  const w = new Workspace(from060().db);
  assert.deepEqual([w.people.member("lea")?.role, w.people.member("ben")?.roles], ["lead", ["till", "lead"]]);
  assert.equal(w.people.member("kim"), null, "a role with an end is not one without");
  assert.ok((w.create(w.people.member("lea")!, { collection: "jobs", data: { title: "a" } }, {}) as Data).record, "an event there is no more stops nothing");
  w.tick();
  refuses("forbidden", () => w.invite(w.people.member("lea")!, { member: "new", name: "New", role: "till" }, {}));
  const apply = (patch: Data) => w.design.apply(owner, { patch }, {});
  const e = refuses("invalid", () => apply({ name: "B" }));
  assert.match(JSON.stringify(e.details), /roles\.lead\.invite.*is gone.*when\.hello\.on.*no event|when\.hello\.on.*no event.*roles\.lead\.invite.*is gone/);
  assert.ok(apply({ name: "B", roles: { lead: { invite: null } }, when: { hello: null } }));
});

test("it moves into a new workspace, where the old columns are left behind", () => {
  const w = from060();
  const tables = Object.fromEntries((w.dump(owner, {}) as { tables: string[] }).tables.map((table) => [table, (w.dump(owner, { table }) as { rows: SqlRow[] }).rows]));
  assert.ok("terms" in tables.members![0]!);
  const s = new Workspace(openDb(":memory:"));
  s.load(owner, { tables });
  assert.deepEqual([s.people.member("lea")?.role, s.people.member("kim")], ["lead", null]);
  const other = new Workspace(openDb(":memory:"));
  refuses("refused", () => other.load(owner, { tables: { ...tables, asks: [{ id: "a" }] } }), /before 0\.21/);
});

test("one that waited since before 0.21 is not opened, rather than what was open in it being lost", () => {
  const db = openDb(":memory:");
  new Workspace(db).people.open();
  db.all("CREATE TABLE asks (id TEXT)");
  assert.match(refuses("refused", () => new Workspace(db), /before 0\.21/).hint!, /0\.60\.2/);
});

test("what was asked with an end before does not become a role without one", () => {
  const s = open(shop());
  inUse(s.workspace);
  const { change } = s.do(banto, "save_member", { id: "till", role: "till", kind: "agent" });
  s.db.all("UPDATE changes SET steps = json_set(steps, '$[0].input.terms', json('{\"till\":{\"until\":\"2027-03-31\"}}')) WHERE id = ?", change);
  refuses("refused", () => s.do(owner, "decide", { change, approve: true }), /no end any more/);
  assert.equal(s.workspace.people.member("till"), null);
});
