import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { localKeys, openLocal, serve } from "../src/hosts/node.ts";
import { call } from "../src/entry/ops.ts";
import type { Actor, Data } from "../src/common/types.ts";
import { as, banto, inUse, open, owner, refuses } from "./helpers.ts";

const club = {
  name: "Club",
  timezone: "Asia/Tokyo",
  collections: {
    people: { fields: { name: { type: "text", required: true }, email: { type: "text", unique: true }, note: { type: "text" }, paid: { type: "date" }, stopped: { type: "boolean", default: false } } },
    articles: { fields: { title: { type: "text" }, body: { type: "text" } } },
    orders: {
      fields: { customer: { type: "ref", to: "people", required: true, default: "=actor.id" }, item: { type: "text" }, sum: { type: "number", default: 0 }, state: { type: "select", options: ["open", "cancelled"], default: "open", locked: true } },
    },
  },
  actions: {
    cancel: { on: "orders", require: [{ check: "state == 'open'", message: "Already cancelled" }], steps: [{ set: { state: "cancelled" } }] },
    big: { input: { item: { type: "text" } }, ask: true, steps: [{ create: "orders", set: { customer: "=actor.id", item: "=input.item", sum: 1000 } }] },
  },
  roles: {
    member: {
      of: "people", where: "not stopped", limit: "5/minute",
      can: { people: { read: { where: "id == actor.id", fields: ["name", "email", "paid"] }, update: { where: "id == actor.id", fields: ["name"] } }, articles: { read: { fields: ["title"] } }, orders: { read: { where: "customer == actor.id" }, create: { fields: ["item"] } } },
      run: { cancel: { where: "customer == actor.id" }, big: true },
    },
    premium: { of: "people", where: "not stopped and paid >= today()", can: { articles: "read" } },
    site: { for: "people", can: { people: { create: { fields: ["name", "email"] }, read: { fields: ["email"] } }, articles: { read: { fields: ["title"] } } } },
    staff: { can: { orders: "read", people: "read" } },
  },
} as unknown as Data;

const site: Actor = { id: "site", name: "Website", role: "site", kind: "agent" };
/** A club with two people in it. */
function begun() {
  const w = open(club);
  const add = (name: string, more: Data = {}) => w.do(owner, "create", { collection: "people", data: { name, email: `${name}@x.example`, ...more } }).record.id as string;
  const [hana, ken] = [add("Hana", { paid: "2027-06-30", note: "late payer" }), add("Ken")];
  return { ...w, hana, ken, be: (id: string) => w.workspace.customers.behalf(site, id) };
}

test("a customer acts with rights of their own, whatever the site may do", () => {
  const { do: run, be, hana, ken } = begun();
  const mine = run(be(hana), "create", { collection: "orders", data: { item: "Map" } }).record;
  assert.equal(mine.customer, hana);
  assert.equal(mine.createdBy, hana);
  assert.deepEqual(run(be(ken), "find", { collection: "orders" }).records, []);
  refuses("not_found", () => run(be(ken), "get", { collection: "orders", id: mine.id }));
  refuses("not_found", () => run(be(ken), "cancel", { id: mine.id }));
  refuses("forbidden", () => run(be(ken), "create", { collection: "orders", data: { item: "Map", customer: hana } }));
  assert.equal(run(be(hana), "cancel", { id: mine.id }).record.state, "cancelled");
  refuses("not_found", () => run(site, "find", { collection: "orders" }));
  assert.deepEqual(run(be(hana), "find", { collection: "people" }).records.map((r: Data) => [r.name, r.note]), [["Hana", undefined]]);
  refuses("forbidden", () => run(be(hana), "update", { collection: "people", id: hana, data: { paid: "2099-01-01" } }));
});

test("the roles of a customer follow their record", () => {
  const { do: run, be, hana, ken, clock } = begun();
  run(owner, "create", { collection: "articles", data: { title: "Trails", body: "All of it" } });
  const read = (who: string) => run(be(who), "find", { collection: "articles" }).records[0].body;
  assert.equal(read(hana), "All of it");
  assert.equal(read(ken), undefined);
  assert.deepEqual(be(hana).roles, ["member", "premium"]);
  clock.now = new Date("2027-07-01T00:00:00Z");
  assert.equal(read(hana), undefined);
  run(owner, "update", { collection: "people", id: ken, data: { stopped: true } });
  refuses("forbidden", () => be(ken));
  run(owner, "delete", { collection: "people", id: hana });
  refuses("forbidden", () => be(hana));
  refuses("forbidden", () => be("nobody"));
});

test("one customer who writes too much stops nobody else", () => {
  const { do: run, be, hana, ken } = begun();
  const write = (who: string) => run(be(who), "create", { collection: "orders", data: { item: "x" } });
  for (let i = 0; i < 5; i++) write(hana);
  refuses("too_many", () => write(hana));
  write(ken);
  run(site, "create", { collection: "people", data: { name: "New", email: "new@x.example" } });
});

test("the same requestId of two customers is two calls", () => {
  const { do: run, be, hana, ken } = begun();
  const write = (who: string) => run(be(who), "create", { collection: "orders", data: { item: "x" }, requestId: "r1" }).record.id;
  assert.equal(write(hana), write(hana));
  assert.notEqual(write(hana), write(ken));
});

test("the journal says who it was, and through what", () => {
  const { do: run, be, hana } = begun();
  const { id } = run(be(hana), "create", { collection: "orders", data: { item: "Map" } }).record;
  const [entry] = run(owner, "history", { collection: "orders", id }).versions;
  assert.equal(entry.by, hana);
  assert.equal(entry.via, "Website");
  assert.equal(entry.agent, undefined);
});

test("only the operations for records are there for a customer", () => {
  const { workspace, do: run, be, hana } = begun();
  for (const op of ["blueprint", "apply", "members", "issue_key", "undo", "messages", "purge", "prepare", "export_csv", "upload_link", "note"]) refuses("forbidden", () => run(be(hana), op));
  assert.equal(run(be(hana), "describe").you.kind, "customer");
  assert.equal(workspace.requests.mayDecide(be(hana), { actor: owner, op: "run.big", subject: ["big"], named: null }), false);
});

test("what a customer asked for runs as them once it is approved, unless they are out by then", () => {
  const { do: run, be, hana, workspace } = begun();
  inUse(workspace);
  const ask = () => run(be(hana), "big", { item: "Tent" }).change as string;
  const [first, second] = [ask(), ask()];
  const slip = workspace.requests.slip(first, owner);
  assert.equal(slip.by.name, "Hana");
  assert.equal(slip.by.app, "Website");
  workspace.requests.decide(owner, { change: first, round: 1, approve: true }, "faceId");
  const [order] = run(be(hana), "find", { collection: "orders" }).records;
  assert.equal(order.customer, hana);
  assert.equal(order.createdBy, hana);
  run(owner, "update", { collection: "people", id: hana, data: { stopped: true } });
  try { workspace.requests.decide(owner, { change: second, round: 1, approve: true }, "faceId"); } catch { /* It may refuse, or say that it failed. */ }
  assert.equal(run(owner, "find", { collection: "orders" }).records.length, 1);
});

test("the owner and banto can look and try as a customer, others cannot", () => {
  const { do: run, hana, ken, be } = begun();
  run(be(hana), "create", { collection: "orders", data: { item: "Map" } });
  assert.equal(run(banto, "find", { collection: "orders", as: `people/${hana}` }).records.length, 1);
  assert.equal(run(banto, "find", { collection: "orders", as: `people/${ken}` }).records.length, 0);
  assert.equal(run(banto, "create", { collection: "orders", data: { item: "Map" }, as: `people/${ken}` }).seenAs.id, ken);
  assert.equal(run(owner, "find", { collection: "orders" }).records.length, 1);
  refuses("forbidden", () => run(banto, "find", { collection: "orders", as: "people/x" }));
  refuses("forbidden", () => run(banto, "find", { collection: "orders", as: `articles/${ken}` }));
  refuses("forbidden", () => run(as("staff"), "find", { collection: "orders", as: `people/${ken}` }));
});

test("erasing the record of a customer leaves their name nowhere", () => {
  const { do: run, be, hana, workspace, db } = begun();
  inUse(workspace);
  run(be(hana), "big", { item: "Tent" });
  run(be(hana), "update", { collection: "people", id: hana, data: { name: "Hanako" } });
  for (const { id } of run(owner, "find", { collection: "orders" }).records) run(owner, "delete", { collection: "orders", id });
  run(owner, "delete", { collection: "people", id: hana });
  const asked = run(owner, "purge", { collection: "people", id: hana });
  if (asked.change && asked.state === "waiting") workspace.requests.decide(owner, { change: asked.change, round: 1, approve: true }, "faceId");
  for (const { name } of db.all("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    if (/^(sqlite_|offsets|blueprints|words)/.test(String(name))) continue;
    for (const row of db.all(`SELECT * FROM "${name}"`)) assert.ok(!/Hana/.test(JSON.stringify(row)), `${name}: ${JSON.stringify(row).slice(0, 300)}`);
  }
});

test("a blueprint says it right, and hears what is odd", () => {
  const { do: run, workspace } = open(club);
  const bad = (roles: Data, message: RegExp) => assert.match(JSON.stringify(refuses("invalid", () => run(owner, "apply", { patch: { roles } })).toJSON()), message);
  bad({ x: { of: "nothing" } }, /name of a collection/);
  bad({ public: { of: "people" } }, /visitors nobody knows/);
  bad({ x: { of: "people", for: "people" } }, /does not go with of/);
  bad({ x: { where: "true" } }, /works with of/);
  bad({ x: { of: "people", approve: true } }, /is for members/);
  bad({ x: { for: "orders" } }, /needs a role with/);
  bad({ x: { of: "people", where: "actor.id == id" } }, /actor/);
  refuses("refused", () => run(owner, "save_member", { id: "eve", role: "member" }), /owner or banto/);
  const { notes } = run(owner, "apply", { patch: { roles: { member: { can: { people: { update: { where: "id == actor.id", fields: ["name", "paid"] } } } } } } });
  assert.match(JSON.stringify(notes), /member can write paid of people, which decides who has the role premium/);
  assert.equal(workspace.customers.who("orders", "x"), null);
});

test("letting customers in, or somebody speak for them, is a matter for a person", () => {
  const { do: run, workspace } = open(club);
  inUse(workspace);
  const asks = (roles: Data) => run(banto, "apply", { patch: { roles }, preview: true }).state ?? run(banto, "apply", { patch: { roles } }).state;
  assert.equal(asks({ gold: { of: "people", can: { orders: "read" } } }), "waiting");
  assert.equal(asks({ staff: { for: "people" } }), "waiting");
  assert.equal(asks({ staff: { of: "people" } }), "waiting");
  assert.equal(asks({ premium: { where: "true" } }), "waiting");
  assert.notEqual(asks({ premium: { where: "not stopped and paid >= today() and name != 'x'" } }), "waiting");
  assert.notEqual(asks({ site: { for: null } }), "waiting");
});

// ---- Over the network ----

const folder = mkdtempSync(join(tmpdir(), "obanto-customers-"));
let local: ReturnType<typeof openLocal>;
let web: Awaited<ReturnType<typeof serve>>;
let keys: Record<string, string>;
let hana = "";
before(async () => {
  local = openLocal(folder, true);
  web = await serve(local, { every: 1e8 });
  const on = local.workspace;
  call(on, owner, "apply", { blueprint: club });
  hana = ((call(on, owner, "create", { collection: "people", data: { name: "Hana", email: "h@x.example" } }) as Data).record as Data).id as string;
  for (const role of ["site", "staff"]) on.people.save({ id: "chg_a", actor: owner, notes: [], now: new Date() } as any, { id: role, name: role, role, kind: "agent" });
  keys = Object.fromEntries(["site", "staff"].map((id) => [id, on.people.newKey(id, null, "all", null).key]));
  keys.owner = localKeys(folder).owner!;
});
after(async () => {
  await web?.stop();
  rmSync(folder, { recursive: true, force: true });
});
const ask = async (path: string, who: string | null, whom?: string, body?: unknown) => {
  const res = await fetch(web.url + path, {
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(who ? { Authorization: `Bearer ${keys[who]}` } : {}), ...(whom === undefined ? {} : { "Obanto-For": whom }) },
  });
  return { status: res.status, body: (await res.json()) as any };
};

test("a site names the customer in a header, and only a role with for may", async () => {
  const made = await ask("/api/create", "site", hana, { collection: "orders", data: { item: "Map" } });
  assert.equal(made.body.record.createdBy, hana);
  assert.equal((await ask("/api/find?collection=orders", "site", hana)).body.records.length, 1);
  assert.equal((await ask("/api/describe", "site", hana)).body.you.id, hana);
  assert.equal((await ask("/api/describe", "site")).body.speaksFor.collection, "people");
  for (const [who, whom] of [["staff", hana], ["owner", hana], [null, hana], ["site", ""], ["site", "owner"], ["site", "nobody"]] as const) {
    const { status } = await ask("/api/find?collection=orders", who, whom);
    assert.equal(status, 403, `${who} for ${whom}`);
  }
  assert.equal((await ask("/mcp", "site", hana, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 403);
  const { body } = await ask("/api/openapi", "site");
  assert.ok(JSON.stringify(body).includes("Obanto-For"));
});
