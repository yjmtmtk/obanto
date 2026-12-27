import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openLocal, serve } from "../src/node.ts";
import { call } from "../src/ops.ts";
import type { Actor, Data } from "../src/types.ts";
import { banto, inUse, open, owner, refuses } from "./helpers.ts";

/** A shop: members sign in with a device, guests hold one order. The program may do nothing by itself but let people in. */
const shop = {
  name: "Shop",
  collections: {
    people: { fields: { name: { type: "text", required: true }, left: { type: "boolean", default: false } } },
    devices: { fields: { person: { type: "ref", to: "people", required: true }, key: { type: "text", unique: true, required: true } } },
    orders: { fields: { person: { type: "ref", to: "people" }, email: { type: "text" }, state: { type: "select", options: ["open", "cancelled"], default: "open" } } },
  },
  actions: {
    sign_up: { input: { name: { type: "text", required: true }, key: { type: "text", required: true } }, oneTime: "30m", steps: [{ create: "people", as: "person", set: { name: "=input.name" } }, { create: "devices", as: "device", set: { person: "=person.id", key: "=input.key" } }], ticket: { of: "people", id: "=person.id", with: { devices: "=device.id" } } },
    enter: { input: { device: { type: "text", required: true } }, oneTime: "30m", steps: [{ find: "devices", where: "id == input.device", as: "device", message: "Nobody knows this device" }], ticket: { of: "people", id: "=device.person", with: { devices: "=device.id" } } },
    order: { input: { email: { type: "text" } }, steps: [{ create: "orders", as: "order", set: { person: "=if(actor.kind == 'customer', actor.id, null)", email: "=input.email" } }], ticket: { of: "orders", id: "=if(order.person == null, order.id, null)" }, answer: { order: "=order.id" } },
    cancel: { on: "orders", steps: [{ set: { state: "cancelled" } }] },
    leave: { on: "people", oneTime: "5m", steps: [{ set: { left: true } }] },
    drop: { on: "devices", oneTime: "5m", steps: [{ delete: true }] },
  },
  roles: {
    member: { of: "people", where: "not left", can: { people: { read: { where: "id == actor.id" } }, devices: { read: { where: "person == actor.id" } }, orders: { read: { where: "person == actor.id" } } }, run: { order: true, cancel: { where: "person == actor.id" }, leave: { where: "id == actor.id" }, drop: { where: "person == actor.id" } } },
    guest: { of: "orders", where: "person == null", can: { orders: { read: { where: "id == actor.id" } } }, run: { cancel: { where: "id == actor.id" } } },
    site: { for: ["people", "orders"], tickets: "30d", run: { sign_up: true, enter: true, order: true } },
  },
} as unknown as Data;

const site: Actor = { id: "site", name: "Website", role: "site", kind: "agent" };
const begun = () => {
  const w = open(shop);
  const value = (action: string, who = site) => w.do(who, "one_time", { action }).oneTime as string;
  const enter = (device: string) => w.do(site, "enter", { device, oneTime: value("enter") }).ticket as string;
  const hold = (ticket: string, who = site) => w.workspace.tickets.holder(who, ticket);
  const joined = (name: string) => { const { ticket, made } = w.do(site, "sign_up", { name, key: name, oneTime: value("sign_up") }) as any; return { ticket: ticket as string, id: hold(ticket).id, device: w.do(owner, "find", { collection: "devices", where: `key == '${name}'` }).records[0].id as string, made }; };
  return { ...w, value, enter, hold, joined };
};

test("a ticket stands for one person, and only with the key it was given to", () => {
  const { do: run, joined, hold, workspace, db } = begun();
  const [hana, ken] = [joined("Hana"), joined("Ken")];
  assert.deepEqual(run(hold(hana.ticket), "find", { collection: "people" }).records.map((r: Data) => r.name), ["Hana"]);
  refuses("not_found", () => run(hold(ken.ticket), "get", { collection: "people", id: hana.id }));
  for (const wrong of ["", "x", `${hana.ticket}x`, hana.id, hana.ticket.slice(0, -1)]) refuses("unauthorized", () => hold(wrong));
  refuses("unauthorized", () => hold(hana.ticket, { ...site, id: "other" }));
  refuses("forbidden", () => workspace.customers.behalf(site, hana.id));
  // Nothing in the database opens anything.
  assert.ok(!db.all("SELECT name FROM sqlite_master WHERE type = 'table'").some(({ name }) => db.all(`SELECT * FROM "${name}"`).some((row) => JSON.stringify(row).includes(hana.ticket.slice(3)))));
});

test("a ticket ends at once: signed out, everywhere, by the shop, with the device, with the time", () => {
  const { do: run, joined, enter, hold, value, clock } = begun();
  const hana = joined("Hana"), more = () => enter(hana.device);
  const [a, b, c] = [more(), more(), more()];
  assert.equal(run(hold(a), "end_ticket").ended, 1);
  refuses("unauthorized", () => hold(a));
  hold(b);
  assert.equal(run(hold(b), "end_ticket", { all: true }).ended, 3);
  refuses("unauthorized", () => hold(c));
  const d = more();
  assert.equal(run(banto, "end_ticket", { of: `people/${hana.id}` }).ended, 1);
  refuses("unauthorized", () => hold(d));
  refuses("forbidden", () => run(site, "end_ticket", { of: `people/${hana.id}` }));
  const e = more();
  run(hold(e), "drop", { id: hana.device, oneTime: value("drop", hold(e)) });
  refuses("unauthorized", () => hold(e));
  refuses("refused", () => enter(hana.device));
  const ken = joined("Ken");
  clock.now = new Date(clock.now.getTime() + 30 * 864e5 + 1);
  refuses("unauthorized", () => hold(ken.ticket));
  const f = enter(ken.device);
  run(hold(f), "leave", { id: ken.id, oneTime: value("leave", hold(f)) });
  refuses("forbidden", () => hold(f));
});

test("a value works once, for one action, one person and one ticket, and not for long", () => {
  const { do: run, joined, enter, hold, value, clock } = begun();
  const hana = joined("Hana"), ken = joined("Ken"), me = hold(hana.ticket), leave = (oneTime?: unknown, who = me, id = hana.id) => run(who, "leave", { id, ...(oneTime === undefined ? {} : { oneTime }) });
  refuses("refused", () => leave(), /confirmed again/);
  refuses("refused", () => leave(value("drop", me)));
  refuses("refused", () => leave(value("leave", hold(ken.ticket))));
  refuses("refused", () => leave(value("leave", hold(enter(hana.device)))));
  for (const wrong of ["", "a.b.c", "..", "x.99999999999999."]) refuses("refused", () => leave(wrong));
  const [v, until, mark] = value("leave", me).split(".");
  refuses("refused", () => leave(`${v}.${Number(until) + 1}.${mark}`));
  const old = value("leave", me);
  clock.now = new Date(clock.now.getTime() + 5 * 60_000);
  refuses("refused", () => leave(old));
});

test("a value is used up only by what went through, and a requestId is no way around it", () => {
  const { do: run, value, joined, hold } = begun();
  const hana = joined("Hana"), one = value("enter");
  refuses("refused", () => run(site, "enter", { device: "nobody", oneTime: one }), /Nobody knows/);
  assert.ok(run(site, "enter", { device: hana.device, oneTime: one, requestId: "r" }).ticket);
  refuses("refused", () => run(site, "enter", { device: hana.device, oneTime: one, requestId: "r" }), /confirmed again/);
  assert.equal(run(site, "enter", { device: hana.device, preview: true }).ticket, undefined);
  // The owner is no customer.
  run(owner, "leave", { id: hana.id });
  refuses("forbidden", () => hold(hana.ticket));
});

test("a guest holds one order and nothing else, and sending the order twice opens the same one", () => {
  const { do: run, hold, joined, db } = begun();
  const [a, b] = [1, 2].map((n) => run(site, "order", { email: `${n}@x.example`, requestId: `r${n}` }) as any), again = run(site, "order", { email: "1@x.example", requestId: "r1" }) as any;
  assert.deepEqual(run(hold(a.ticket), "find", { collection: "orders" }).records.map((r: Data) => r.id), [a.answer.order]);
  assert.equal(again.answer.order, a.answer.order);
  assert.notEqual(again.ticket, a.ticket);
  assert.equal(hold(again.ticket).id, hold(a.ticket).id);
  refuses("not_found", () => run(hold(a.ticket), "cancel", { id: b.answer.order }));
  assert.equal(run(hold(a.ticket), "cancel", { id: a.answer.order }).record.state, "cancelled");
  refuses("forbidden", () => run(site, "find", { collection: "orders" }));
  assert.equal(run(hold(joined("Hana").ticket), "order", {}).ticket, undefined);
  assert.ok(!JSON.stringify(db.all("SELECT response FROM requests")).includes("tk_"));
});

test("a blueprint says it right, and letting more in is a matter for a person", () => {
  const { do: run, workspace } = open(shop);
  const bad = (patch: Data, message: RegExp) => assert.match(JSON.stringify(refuses("invalid", () => run(owner, "apply", { patch })).toJSON()), message);
  bad({ roles: { site: { for: ["people", "nothing"] } } }, /name of a collection/);
  bad({ roles: { site: { for: ["people", "devices", "orders"] } } }, /needs a role with/);
  bad({ roles: { site: { tickets: "soon" } } }, /how long a sign-in lasts/);
  bad({ roles: { site: { tickets: null } } }, /which may speak for them/);
  bad({ roles: { guest: { tickets: "1d" } } }, /goes with for/);
  bad({ actions: { leave: { oneTime: "2y" } } }, /how long the value works/);
  bad({ actions: { leave: { ask: true } } }, /does not go with ask/);
  bad({ actions: { enter: { ticket: { of: "people", id: "=nobody.id" } } } }, /nobody/);
  inUse(workspace);
  const asks = (patch: Data) => run(banto, "apply", { patch, preview: true }).needsApproval !== undefined;
  assert.ok(asks({ roles: { site: { tickets: "60d" } } }));
  assert.ok(!asks({ roles: { site: { tickets: "7d" } } }));
  assert.ok(asks({ actions: { leave: { oneTime: null } } }));
  assert.ok(asks({ actions: { leave: { oneTime: "20m" } } }));
  assert.ok(!asks({ actions: { leave: { oneTime: "1m" } } }));
  assert.ok(asks({ actions: { enter: { ticket: { with: null } } } }));
});

test("over the network the ticket is a header, beside the key", async () => {
  const folder = mkdtempSync(join(tmpdir(), "obanto-tickets-")), local = openLocal(folder, true), web = await serve(local, { every: 1e8 });
  try {
    const on = local.workspace;
    call(on, owner, "apply", { blueprint: shop });
    on.people.save({ id: "chg_a", actor: owner, notes: [], now: new Date() } as any, { id: "site", name: "Site", role: "site", kind: "agent" });
    const key = on.people.newKey("site", null, "all", null).key;
    const ask = async (op: string, body: Data = {}, ticket?: string, more: Record<string, string> = {}) => { const r = await fetch(`${web.url}/api/${op}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...(ticket === undefined ? {} : { "Obanto-Ticket": ticket }), ...more }, body: JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as any }; };
    const { oneTime } = (await ask("one_time", { action: "sign_up" })).body;
    const all = await Promise.all([1, 2, 3].map((n) => ask("sign_up", { name: `Hana${n}`, key: `k${n}`, oneTime })));
    assert.deepEqual(all.map((a) => a.status).sort(), [200, 409, 409]);
    const { ticket } = all.find((a) => a.status === 200)!.body, id = (await ask("find", { collection: "people" }, ticket)).body.records[0].id;
    assert.equal((await ask("describe", {}, ticket)).body.you.id, id);
    assert.match((await ask("describe")).body.speaksFor.how, /Obanto-Ticket/);
    assert.equal((await ask("find", { collection: "people" }, undefined, { "Obanto-For": id })).status, 403);
    assert.equal((await ask("find", { collection: "people" }, "tk_wrong", { "Obanto-For": id })).status, 401);
    assert.equal((await ask("find", { collection: "people" }, "")).status, 401);
    assert.equal((await fetch(`${web.url}/api/find`, { method: "POST", headers: { "Content-Type": "application/json", "Obanto-Ticket": ticket }, body: '{"collection":"people"}' })).status, 403);
    assert.equal((await fetch(`${web.url}/api/find`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${ticket}` }, body: '{"collection":"people"}' })).status, 401);
    const again = await ask("leave", { id }, ticket, { "Accept-Language": "ja" });
    assert.equal(again.body.error.text, "もう一度お確かめください。時間がたったか、すでに使われています。");
    assert.equal((await ask("end_ticket", {}, ticket)).body.ended, 1);
    assert.equal((await ask("find", { collection: "people" }, ticket)).status, 401);
  } finally {
    await web.stop();
    rmSync(folder, { recursive: true, force: true });
  }
});
