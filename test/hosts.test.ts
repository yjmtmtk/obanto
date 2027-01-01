import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { handle } from "../src/http.ts";
import type { Actor, Data } from "../src/types.ts";
import { view } from "../src/view.ts";
import { voice } from "../src/messages.ts";
import { banto, inUse, open, owner, refuses } from "./helpers.ts";

/** Members who bring in others without the owner, and that nobody gets more that way than they had. */
const site = "https://w.example";
const firm = (): Data => ({
  name: "Firm", timezone: "Asia/Tokyo",
  collections: {
    jobs: { fields: { title: { type: "text", required: true }, cost: { type: "number" }, by: { type: "member" }, who: { type: "member" } } },
    pay: { fields: { amount: { type: "number" } } },
  },
  actions: {
    close: { on: "jobs", ask: true, approver: "=target.by", steps: [{ set: { title: "closed" } }] },
  },
  roles: {
    lead: { label: "Lead", can: { jobs: true }, run: { close: true }, invite: { helper: 2, driver: 1 } },
    helper: { label: "Helper", can: { jobs: { read: { fields: ["title", "by"] }, update: { fields: ["title"], where: "who == actor.id" } } } },
    driver: { label: "Driver", can: { jobs: { read: { fields: ["title"] } } } },
    clerk: { label: "Clerk", can: { pay: true } },
  },
});
function start(blueprint = firm()) {
  const t = open(blueprint);
  for (const [id, role] of [["ann", "lead"], ["tom", "lead"], ["cleo", "clerk"]] as const) t.do(owner, "save_member", { id, name: id, role });
  inUse(t.workspace);
  const ai = (id: string): Actor => t.workspace.people.member(id, "agent")!;
  const code = (key: string) => t.workspace.people.spend(createHash("sha256").update(key).digest("hex"));
  /** Somebody uses their code: their AI gets a key of its own. */
  const enter = (key: string) => { const who = code(key)!; return t.workspace.people.newKey(who.id, "Claude", "mcp", 90).key; };
  const say = (change: string) => t.do(owner, "decide", { change, approve: true });
  return { ...t, ai, code, enter, say };
}

test("a host's AI brings somebody in, nobody is asked, and the code works once", () => {
  const t = start();
  const ben = t.do(t.ai("ann"), "invite", { member: "ben", name: "Ben", role: "helper" });
  assert.equal(ben.invite, "ai");
  assert.match(ben.key, /^obnt_/);
  assert.equal(t.do(owner, "changes", { state: "waiting" }).changes.length, 0);
  assert.equal(t.code(ben.key)!.id, "ben");
  assert.equal(t.code(ben.key), null);
  const listed = t.do(owner, "members").members.find((m: Data) => m.id === "ben");
  assert.equal(listed.invitedBy, "ann");
  refuses("forbidden", () => t.do(t.ai("ben"), "invite", { member: "kim", name: "Kim", role: "helper" }));
});

test("a host gives only the roles they were given to give, and as many as they may", () => {
  const t = start();
  const ann = t.ai("ann");
  for (const role of ["lead", "clerk", "owner", "banto"]) refuses("forbidden", () => t.do(ann, "invite", { member: "x", name: "X", role }), /cannot give/);
  refuses("forbidden", () => t.do(ann, "invite", { member: "x", name: "X", roles: ["helper", "clerk"] }));
  for (const member of ["owner", "cleo", "tom"]) refuses("forbidden", () => t.do(ann, "invite", { member }));
  refuses("forbidden", () => t.do(ann, "issue_key", { member: "ann" }));
  t.do(ann, "invite", { member: "ben", name: "Ben", role: "helper" });
  refuses("refused", () => t.do(ann, "invite", { people: [{ member: "k1", name: "K", role: "helper" }, { member: "k2", name: "K", role: "helper" }] }), /as many/);
  assert.equal(t.do(owner, "members").members.some((m: Data) => m.id === "k1"), false, "all of them or none");
  t.do(ann, "invite", { member: "kim", name: "Kim", role: "helper" });
  assert.deepEqual(Object.values(t.do(ann, "describe").you.mayInvite).map((m: any) => m.left), [0, 1]);
  refuses("refused", () => t.do(ann, "invite", { member: "lee", name: "Lee", role: "helper" }));
  t.do(ann, "save_member", { id: "kim", disabled: true });
  t.do(ann, "invite", { member: "lee", name: "Lee", role: "helper" });
  t.do(t.ai("tom"), "invite", { member: "zoe", name: "Zoe", role: "helper" });
});

test("a host changes and stops only their own, and never lets back in who was stopped", () => {
  const t = start();
  const [ann, tom] = [t.ai("ann"), t.ai("tom")];
  const key = t.enter(t.do(ann, "invite", { member: "ben", name: "Ben", role: "helper" }).key);
  refuses("forbidden", () => t.do(tom, "save_member", { id: "ben", disabled: true }));
  refuses("forbidden", () => t.do(tom, "invite", { member: "ben" }));
  refuses("forbidden", () => t.do(ann, "save_member", { id: "cleo", disabled: true }));
  refuses("forbidden", () => t.do(ann, "save_member", { id: "ann", role: "clerk" }));
  refuses("forbidden", () => t.do(ann, "save_member", { id: "ben", kind: "agent" }));
  refuses("forbidden", () => t.do(ann, "save_member", { id: "ben", role: "clerk" }));
  refuses("not_found", () => t.do(ann, "save_member", { id: "new", role: "helper" }));
  assert.deepEqual(t.do(ann, "members").members, [{ id: "ben", name: "Ben", role: "helper", connected: true }]);
  assert.equal(t.do(ann, "save_member", { id: "ben", role: "driver" }).member.role, "driver");
  t.do(ann, "save_member", { id: "ben", disabled: true });
  refuses("unauthorized", () => t.workspace.people.authenticate(key));
  const back = t.do(ann, "save_member", { id: "ben", disabled: false });
  assert.equal(back.state, "waiting");
  t.say(back.change);
  assert.equal(t.workspace.people.authenticate(key).actor.id, "ben");
  // Given more by the owner, they are no longer the host's.
  t.do(owner, "save_member", { id: "ben", roles: ["driver", "clerk"] });
  refuses("forbidden", () => t.do(ann, "save_member", { id: "ben", disabled: true }));
  refuses("forbidden", () => t.do(ann, "save_member", { id: "ben", role: "driver" }));
});

test("no host can pass for somebody who is in, or get a device for them", () => {
  const t = start();
  const ann = t.ai("ann");
  const first = t.do(ann, "invite", { member: "ben", name: "Ben", role: "helper" });
  const second = t.do(ann, "invite", { member: "ben" });
  assert.equal(t.code(first.key), null, "the code before ends, so none is kept back");
  t.enter(second.key);
  const again = t.do(ann, "invite", { member: "ben" });
  assert.equal(again.state, "waiting", "the owner decides about another way in");
  assert.equal(JSON.stringify(again).includes("obnt_"), false);
  for (const input of [{ member: "kim", name: "Kim", role: "helper", device: true }, { member: "kim", name: "Kim", role: "helper", terms: { helper: { from: "2099-01-01" } } }, { member: "ben", device: true }]) {
    const asked = t.do(ann, "invite", input);
    assert.equal(asked.state, "waiting", JSON.stringify(input));
    assert.equal(JSON.stringify(asked).includes("obnt_"), false);
  }
  assert.equal(t.do(owner, "members").members.some((m: Data) => m.id === "kim"), false);
  const asked = t.do(ann, "invite", { member: "kim", name: "Kim", role: "helper", device: true });
  assert.equal(t.say(asked.change).result.invite, "device");
  assert.equal(t.do(owner, "members").members.find((m: Data) => m.id === "kim").invitedBy, "ann");
  assert.equal(t.do(t.ai("cleo"), "invite", { device: true }).state, "waiting", "everybody else asks as before");
});

test("nobody gets to decide their own request through somebody they brought in", () => {
  const t = start();
  const ann = t.ai("ann");
  t.enter(t.do(ann, "invite", { member: "ben", name: "Ben", role: "helper" }).key);
  const { id } = t.do(owner, "create", { collection: "jobs", data: { title: "a", by: "ben" } }).record;
  const mine = t.do(ann, "close", { id });
  assert.equal(mine.approver, "owner");
  refuses("not_found", () => t.do(t.workspace.people.member("ben")!, "decide", { change: mine.change, approve: true }));
  const his = t.do(t.ai("tom"), "close", { id });
  assert.equal(t.do(t.workspace.people.member("ben")!, "decide", { change: his.change, approve: true }).state, "done");
});

test("an id that the blueprint names is not for a host to take", () => {
  const bp = firm() as any;
  bp.actions.close.approver = "sato";
  const t = start(bp);
  refuses("refused", () => t.do(t.ai("ann"), "invite", { member: "sato", name: "S", role: "helper" }), /means something/);
});

test("a role gives no more than it has, also after either of them changes", () => {
  const t = start();
  const wide = (roles: Data, what: RegExp) => assert.throws(() => t.do(owner, "apply", { patch: { roles } }), (e: any) => (assert.match(JSON.stringify(e.details), what), true));
  wide({ helper: { can: { pay: true } } }, /can\.pay\.read/);
  wide({ helper: { can: { jobs: { read: { fields: ["title", "by", "cost"] }, delete: true } } }, lead: { can: { jobs: { delete: null, read: { fields: ["title", "by"] }, create: true, update: true } } } }, /can\.jobs\.read, can\.jobs\.delete/);
  wide({ helper: { approve: true } }, /approve/);
  wide({ helper: { journal: true } }, /journal/);
  wide({ helper: { upload: true } }, /upload/);
  wide({ lead: { can: { jobs: { read: { where: "by == actor.id" }, create: true, update: true, delete: true } } } }, /can\.jobs\.read/);
  wide({ lead: { invite: { clerk: 1 } } }, /can\.pay/);
  for (const [invite, what] of [[{ lead: 1 }, /may invite itself/], [{ nobody: 1 }, /no role/], [{ owner: 1 }, /no role/], [{ helper: 0 }, /from 1 to/], [{ helper: true }, /from 1 to/]] as const) wide({ lead: { invite } }, what);
  assert.throws(() => t.do(owner, "apply", { patch: { actions: { close: { approver: "helper" } } } }), (e: any) => /approving close/.test(JSON.stringify(e.details)));
  t.do(owner, "apply", { patch: { roles: { helper: { limit: "10/minute" } } } });
});

test("the owner is asked when a role may bring in more, in words, and not when it may less", () => {
  const t = start();
  const ask = (roles: Data) => t.do(banto, "apply", { patch: { roles } });
  const more = ask({ lead: { invite: { helper: 5 } } });
  assert.equal(more.state, "waiting");
  const page = (lang: string) => JSON.stringify(view(t.workspace.requests.slip(more.change, owner) as never, voice(lang)));
  assert.match(page("ja"), /あなたに確かめずに招待できる役割/);
  assert.match(page("ja"), /Helper（1人につき5人まで）/);
  assert.match(page("en"), /Helper \(up to 5 each\)/);
  assert.equal(ask({ lead: { invite: { helper: 1 } } }).state, undefined);
  assert.equal(ask({ boss: { can: { jobs: true, pay: true }, invite: { clerk: 3 } } }).state, "waiting", "a new role too, before anybody has it");
});

test("who brought others in and leaves does not take them along, and the owner hears of it", () => {
  const t = start();
  t.do(t.ai("ann"), "invite", { member: "ben", name: "Ben", role: "helper" });
  assert.equal(t.do(owner, "save_member", { id: "ann", name: "Ann" }).attention, undefined);
  assert.match(t.do(owner, "save_member", { id: "ann", disabled: true }).attention[0], /Ben \(ben\)/);
  assert.equal(t.workspace.people.member("ben")!.role, "helper");
});

test("the host's AI gets the words to send, and an app made outside gets nothing of it", async () => {
  const t = start();
  const { key } = t.workspace.people.newKey("ann", "Claude", "mcp", 3);
  const ask = async (name: string, args: Data) => {
    const reply = await handle(new Request(`${site}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), { workspace: t.workspace, blobs: null, origin: "1.2.3.4" } as never);
    return JSON.parse(((await reply.json()) as any).result.content[0].text);
  };
  const one = await ask("invite", { member: "ben", name: "Ben", role: "helper" });
  assert.ok(one.text.includes(one.code) && one.text.includes(`${site}/llms.txt`) && one.text.includes("ann at Firm"));
  const many = await ask("invite", { people: [{ member: "kim", name: "Kim", role: "helper" }, { member: "lee", name: "Lee", role: "driver" }] });
  assert.ok(many.people.every((p: Data) => String(p.text).includes(String(p.code))));
  const tried = await ask("invite", { member: "ben", preview: true });
  assert.equal(JSON.stringify(tried).includes("obnt_"), false);
  assert.equal(t.workspace.db.all("SELECT 1 FROM journal WHERE after LIKE '%obnt_%' OR said LIKE '%obnt_%'").length, 0, "no code stays in the journal");
  refuses("forbidden", () => t.do({ ...t.ai("ann"), outside: true }, "invite", { member: "x", name: "X", role: "helper" }));
});
