import assert from "node:assert/strict";
import { inUse, open, owner } from "./helpers.ts";

/** A company whose people are records, for the tests of src/core/persons.ts. */
export const now = "(from == null or from <= today()) and (until == null or until >= today())";
const claim = { read: { where: "who == actor.id" }, create: { where: "who == actor.id", fields: ["who", "sum"] } };
const headClaims = { read: { where: "who == actor.id or who.dept.head == actor.id" }, create: { where: "who == actor.id", fields: ["who", "sum"] } };
export const B: any = { name: "Co", timezone: "Asia/Tokyo", collections: {
  depts: { fields: { name: { type: "text" }, head: { type: "ref", to: "staff" }, temps: { type: "rollup", from: "staff", via: "dept", op: "count", where: "rank == 'temp' and not left" } }, rules: [{ check: "temps <= 2", message: "Two temps at most" }] },
  staff: { title: "name", fields: { name: { type: "text" }, dept: { type: "ref", to: "depts" }, rank: { type: "select", options: ["head", "temp", "books"] }, from: { type: "date" }, until: { type: "date" }, left: { type: "boolean", default: false }, phone: { type: "text" } } },
  claims: { fields: { who: { type: "ref", to: "staff", default: "=actor.id" }, sum: { type: "number" }, ok: { type: "boolean", locked: true } } } },
  actions: { approve_claim: { on: "claims", ask: true, approver: "=target.who.dept.head", steps: [{ set: { ok: true } }, { tell: "=target.who", title: "ok" }] },
    promote: { on: "staff", input: { to: { type: "text" } }, steps: [{ set: { rank: "=input.to" } }] } },
  roles: {
    temp: { of: "staff", signIn: true, where: `rank == 'temp' and not left and ${now}`, can: { claims: claim, staff: { read: { where: "id == actor.id", fields: ["name", "phone", "until", "rank"] }, update: { where: "id == actor.id", fields: ["phone"] } } }, run: { approve_claim: { where: "who == actor.id" } } },
    head: { of: "staff", signIn: true, where: `rank == 'head' and not left and ${now}`, can: { claims: headClaims,
      staff: { read: { where: "id == actor.id or dept.head == actor.id" }, create: { where: "dept.head == actor.id", fields: ["name", "dept", "rank", "from", "until", "left"] }, update: { where: "id == actor.id or dept.head == actor.id", fields: ["name", "from", "until", "left", "rank", "phone"] }, delete: { where: "dept.head == actor.id" }, invite: { where: "dept.head == actor.id" } },
      depts: { read: { where: "head == actor.id" } } }, run: { approve_claim: { where: "who == actor.id" }, promote: { where: "dept.head == actor.id" } } },
    books: { of: "staff", signIn: true, where: "rank == 'books' and not left", can: { claims: "read", staff: "read" }, approve: true } } };
/** Does it, and says along with it which role it gives once the answer names one, as an AI does that has read the answer. */
export const sure = (w: any, actor: any, op: string, input: any) => {
  try { return w.do(actor, op, input); } catch (e: any) { if (!e.details?.gives) throw e; return w.do(actor, op, { ...input, gives: e.details.gives }); }
};
export function company(bp: any = B) {
  const w: any = open(bp); inUse(w.workspace);
  const P = w.workspace.people;
  const mk = (a: any, c: string, data: any) => w.do(a, "create", { collection: c, data });
  const id = (r: any) => (assert.ok(r.record, JSON.stringify(r)), r.record.id as string);
  const d1 = id(mk(owner, "depts", { name: "Sales" })), d2 = id(mk(owner, "depts", { name: "Stock" }));
  const h1 = id(mk(owner, "staff", { name: "Aoi", dept: d1, rank: "head" })), h2 = id(mk(owner, "staff", { name: "Ken", dept: d2, rank: "head" }));
  w.do(owner, "update", { collection: "depts", id: d1, data: { head: h1 } }); w.do(owner, "update", { collection: "depts", id: d2, data: { head: h2 } });
  const enter = (who: string) => { const { key } = P.newKey(who, "Claude", "mcp", 30); return () => ({ ...P.authenticate(key).actor, kind: "agent" as const }); };
  /** The way in with the code of an invitation. */
  const useCode = async (code: string) => { const { createHash } = await import("node:crypto"); const k = P.connect({ code: createHash("sha256").update(code).digest("hex") }, "AI", "mcp"); return k && (() => ({ ...P.authenticate(k.key).actor, kind: "agent" as const })); };
  const ask = (r: any) => r.status === "waiting" || r.waiting || r.state === "waiting" || (r.change && !r.record);
  return { w, P, mk, id, d1, d2, h1, h2, aoi: enter(h1), ken: enter(h2), enter, useCode, ask };
}
