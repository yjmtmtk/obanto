import assert from "node:assert/strict";
import { test } from "node:test";
import { beyond } from "../src/blueprint/rights.ts";
import { voice } from "../src/common/messages.ts";
import { view } from "../src/entry/view.ts";
import { banto, owner, refuses } from "./helpers.ts";
import { B, company, sure } from "./persons.ts";

/**
 * Nobody gets more rights than somebody knew of who may give them (src/core/assent.ts). The first tests are ways that were open once. The last one knows no ways:
 * it lets people write what they may into made-up companies and looks after every change who can do more than before.
 */

const waits = (w: any) => w.do(owner, "changes", { state: "waiting" }).changes;
const decide = (c: any, change: string, approve = true) => c.w.workspace.requests.decide(c.P.member("owner"), { change, round: 1, approve }, "faceId");
/** Leaders write a wish, and something turns it into a role. */
const wishes = (more: any = {}) => {
  const bp: any = structuredClone(B);
  bp.collections.staff.fields.wish = { type: "text" }; bp.collections.depts.rules = [];
  bp.roles.head.can.staff.update.fields.push("wish"); bp.roles.head.can.staff.create.fields.push("wish");
  bp.actions.lift = { on: "staff", steps: [{ if: "wish != null", set: { rank: "=wish" } }] };
  return Object.assign(bp, more);
};

test("what somebody else wrote becomes no role because the owner does something else", () => {
  const c = company(wishes({ when: { w: { on: "claims.update", run: "lift", id: "=who" } } })), { w, aoi } = c;
  const t = c.id(c.mk(owner, "staff", { name: "Mio", dept: c.d1, rank: "temp" })), mio = c.enter(t);
  const k = c.id(c.mk(owner, "claims", { who: t, sum: 1 })); w.do(aoi(), "update", { collection: "staff", id: t, data: { wish: "books" } });
  const input = { collection: "claims", id: k, data: { sum: 2 } };
  refuses("refused", () => w.do(owner, "update", input)); assert.equal(mio().role, "temp");
  refuses("refused", () => w.do(owner, "lift", { id: t })); assert.equal(mio().role, "temp");
  refuses("refused", () => w.do(owner, "update", { ...input, gives: { [t]: ["temp"] } }));
  assert.ok(w.do(owner, "update", { ...input, gives: { [t]: ["books"] } }).record); assert.equal(mio().role, "books");
});
test("a field that somebody filled in before counts as theirs", () => {
  const bp = wishes(); bp.roles.head.can.staff.update.fields.push("rank"); bp.collections.staff.fields.active = { type: "boolean", default: false };
  for (const r of ["temp", "books"]) bp.roles[r].where = `rank == '${r}' and active`;
  const c = company(bp), { w, aoi } = c; const t = c.id(c.mk(owner, "staff", { name: "Mio", dept: c.d1, rank: "temp", active: true })); c.enter(t); w.do(owner, "update", { collection: "staff", id: t, data: { active: false } });
  assert.ok(w.do(aoi(), "update", { collection: "staff", id: t, data: { rank: "books" } }).record, "while nothing comes of it, nobody is asked");
  refuses("refused", () => w.do(owner, "update", { collection: "staff", id: t, data: { active: true } }));
  assert.ok(w.do(owner, "update", { collection: "staff", id: t, data: { active: true, rank: "books" } }).record, "said in full, nothing more is needed");
  assert.ok(w.do(owner, "update", { collection: "staff", id: t, data: { name: "Mia" } }).record);
});
test("an invitation says what it lets in", () => {
  const c = company(), { w, aoi } = c; const t = c.id(c.mk(aoi(), "staff", { name: "Mio", dept: c.d1, rank: "books" }));
  refuses("refused", () => w.do(owner, "invite", { member: t })); refuses("refused", () => w.do(owner, "issue_key", { member: t }));
  assert.ok(w.do(owner, "invite", { member: t, gives: { [t]: ["books"] } }).key);
});
test("the owner agrees to the role they saw, not to one written since", () => {
  const c = company(wishes()), { w, aoi } = c; const t = c.id(c.mk(aoi(), "staff", { name: "Mio", dept: c.d1, rank: "temp" }));
  const asked = w.do(aoi(), "invite", { member: t, device: true }).change; assert.ok(asked);
  w.do(aoi(), "update", { collection: "staff", id: t, data: { rank: "books" } });
  assert.throws(() => decide(c, asked), /changed after this was asked/); assert.equal(w.db.all("SELECT 1 FROM keys WHERE member = ?", t).length, 0);
});
test("many at once are said with one answer", () => {
  const c = company(wishes()), { w } = c; const all = ["A", "B", "C"].map((name) => c.id(c.mk(owner, "staff", { name, dept: c.d1, rank: "temp" }))); all.forEach((id) => c.enter(id));
  const ends = (until: string | null) => ({ collection: "staff", records: all.map((id) => ({ id, data: { until } })) });
  assert.equal(w.do(owner, "update", ends("2026-12-31")).updated, 3, "what they have already is nothing new");
  const input = { collection: "staff", records: all.map((id) => ({ id, data: { rank: "books" } })) };
  assert.equal(sure(w, owner, "update", input).updated, 3); assert.equal(w.do(owner, "changes", { state: "waiting" }).changes.length, 0);
});

test("a condition that becomes wider names whom it fits by what is written already", () => {
  const c = company(wishes()), { w, aoi } = c; const t = c.id(c.mk(owner, "staff", { name: "Mio", dept: c.d1, rank: "temp" })), mio = c.enter(t);
  w.do(aoi(), "update", { collection: "staff", id: t, data: { wish: "books" } });
  const wider = { patch: { roles: { books: { where: "(rank == 'books' or wish == 'books') and not left" }, temp: { where: "rank == 'temp' and wish == null" } } } };
  assert.deepEqual(w.do(owner, "plan", wider).gives, { [t]: ["books"] });
  refuses("refused", () => w.do(owner, "apply", wider)); assert.equal(mio().role, "temp");
  const asked = w.do(banto, "apply", wider).change; const page = view(w.workspace.requests.slip(asked, c.P.member("owner")), voice("ja"));
  assert.ok(page.sections.some((s: any) => s.rows.some((r: any) => r.after === "「Mio」")), "the page says who");
  const done = sure(w, owner, "apply", wider); assert.equal(mio().role, "books");
  assert.ok(w.do(owner, "undo", { change: done.change, gives: { [t]: ["temp"] } })); assert.equal(mio().role, "temp");
  assert.ok(w.do(owner, "apply", { rename: { "staff.left": "gone" }, patch: { roles: { books: { where: "rank == 'books' and not gone" }, head: { where: B.roles.head.where.replace("left", "gone") }, temp: { where: B.roles.temp.where.replace("left", "gone") } }, collections: { depts: { fields: { temps: { where: "rank == 'temp' and not gone" } } } } } }).revision, "another name gives nobody anything");
});
test("an action may not take what every operation takes, and one from before keeps it", () => {
  const bp = wishes(); bp.actions.hand = { on: "staff", input: { gives: { type: "text" } }, steps: [{ set: { wish: "=input.gives" } }] };
  assert.throws(() => company(bp));
  const c = company(wishes()), { w } = c; const body = JSON.parse(w.db.all("SELECT body FROM blueprints ORDER BY rev DESC LIMIT 1")[0].body); body.actions.hand = bp.actions.hand;
  w.db.all("UPDATE blueprints SET body = ? WHERE rev = (SELECT max(rev) FROM blueprints)", JSON.stringify(body)); w.workspace.forget();
  const t = c.id(c.mk(owner, "staff", { name: "Mio", dept: c.d1, rank: "temp" }));
  w.do(owner, "hand", { id: t, gives: "books" }); assert.equal(w.do(owner, "get", { collection: "staff", id: t }).record.wish, "books");
});

test("whoever may approve is asked about what follows from something else they did", () => {
  const bp = wishes();
  bp.actions.pay = { on: "claims", ask: true, steps: [{ set: { ok: true } }] };
  bp.when = { pays: { on: "claims.update", if: "sum != before.sum", run: "pay" } };
  const c = company(bp), { w } = c, k = c.id(c.mk(owner, "claims", { who: c.h1, sum: 1 })), ok = () => w.do(owner, "get", { collection: "claims", id: k }).record.ok ?? null;
  const asked = w.do(owner, "update", { collection: "claims", id: k, data: { sum: 2 } }); assert.equal(ok(), null); assert.ok(c.ask(asked));
  decide(c, asked.change); assert.equal(ok(), true);
  const other = c.id(c.mk(owner, "claims", { who: c.h1, sum: 1 })); assert.equal(w.do(owner, "pay", { id: other }).record.ok, true, "by hand they know it");
});
test("a record with a confirmation that something else writes", () => {
  const bp = wishes(); bp.collections.stock = { fields: { n: { type: "number" } }, ask: { update: "n < 0" } }; bp.collections.sales = { fields: { item: { type: "ref", to: "stock" }, q: { type: "number" } } };
  bp.actions.take = { on: "sales", steps: [{ update: "stock", where: "id == target.item", set: { n: "=n - target.q" } }] }; bp.when = { sold: { on: "sales.create", run: "take" } };
  const c = company(bp), { w } = c, item = c.id(c.mk(owner, "stock", { n: 3 })), n = () => w.do(owner, "get", { collection: "stock", id: item }).record.n;
  assert.ok(c.mk(owner, "sales", { item, q: 2 }).record); assert.equal(n(), 1);
  const asked = c.mk(owner, "sales", { item, q: 2 }); assert.ok(c.ask(asked)); assert.equal(n(), 1);
  assert.ok(w.do(owner, "update", { collection: "stock", id: item, data: { n: -1 } }).record, "by hand they know it");
});
test("what somebody typed themself asks no more because something else writes to it too", () => {
  for (const ask of ["sum > 100", true] as const) {
    const bp = wishes(); Object.assign(bp.collections.claims, { ask: { create: ask, update: ask } }); bp.collections.claims.fields.stamp = { type: "number" };
    bp.actions.mark = { on: "claims", steps: [{ set: { stamp: "=sum + 1" } }] }; bp.actions.grow = { on: "claims", steps: [{ set: { sum: "=sum * 10" } }] };
    bp.when = { m: { on: ["claims.create", "claims.update"], if: "stamp == null or sum != before.sum", run: "mark" } };
    const c = company(bp), { w } = c, one = c.mk(owner, "claims", { who: c.h1, sum: 200 });
    assert.equal(one.record?.stamp, 201, `${ask}`); assert.equal(w.do(owner, "update", { collection: "claims", id: one.record.id, data: { sum: 300 } }).record?.stamp, 301);
    w.do(owner, "apply", { patch: { when: { m: { run: "grow", if: "sum < 100" } } } });
    const grown = c.mk(owner, "claims", { who: c.h1, sum: 50 }); assert.equal(c.ask(grown), ask !== true, "500 they did not type");
    assert.ok(c.ask(w.do(banto, "create", { collection: "claims", data: { who: c.h1, sum: 200 } })));
  }
  // A condition that is empty until `when` fills in what it goes by.
  for (const [fills, field, asks] of [[500, "price", true], [50, "price", false], [500, "stamp", false]] as const) {
    const bp = wishes(); bp.collections.claims.ask = { create: "price > 100" }; Object.assign(bp.collections.claims.fields, { price: { type: "number" }, stamp: { type: "number" } });
    bp.actions.fill = { on: "claims", steps: [{ set: { [field]: fills } }] }; bp.when = { f: { on: "claims.create", run: "fill" } };
    const c = company(bp); assert.equal(c.ask(c.mk(owner, "claims", { who: c.h1, sum: 1 })), asks, `${field} ${fills}`);
  }
});

// ---- Without knowing the way ----

const COUNT = Number(process.env.ASSENT ?? 40);
function dice(seed: number) { let a = seed * 7919 + 1; return (n: number) => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }; }
test(`${COUNT} made-up companies: whoever can do more afterwards was given it by somebody who knew`, () => {
  let gains = 0, asked = 0, refused = 0;
  for (let seed = 1; seed <= COUNT; seed++) {
    const r = dice(seed), pick = <T>(list: T[]): T => list[r(list.length)]!;
    const bp = wishes(); const extra = r(3);
    bp.collections.staff.fields.active = { type: "boolean", default: true }; bp.roles.head.can.staff.update.fields.push("active");
    if (extra) for (const n of ["temp", "books", "head"]) bp.roles[n].where += extra === 1 ? " and active" : " and (active or until != null)";
    bp.actions.touch = { on: "claims", steps: [{ set: { sum: "=sum + 1" } }] };
    bp.when = pick<any>([{}, { w: { on: "claims.update", run: "lift", id: "=who" } }, { w: { on: "staff.update", if: "wish != before.wish", run: "lift", id: "=id" } }, { w: { on: "depts.update", run: "lift", id: "=head" } }]);
    if (r(2)) bp.jobs = { nightly: { at: "01:00", run: "lift", where: "wish != null" } };
    const c = company(bp), { w } = c, people = [c.h1, c.h2];
    for (const name of ["A", "B", "C", "D"]) people.push(c.id(c.mk(owner, "staff", { name, dept: pick([c.d1, c.d2]), rank: pick(["temp", "books"]) })));
    const enter = new Map(people.slice(0, 5).map((p) => [p, p === c.h1 ? c.aoi : p === c.h2 ? c.ken : c.enter(p)]));
    const claims = people.map((who) => c.id(c.mk(owner, "claims", { who, sum: 1 })));
    /** What everybody with a way in could do on any day, in the records as they stand. */
    const rights = () => new Map(people.map((p) => [p, w.db.all("SELECT 1 FROM keys WHERE member = ? AND revoked_at IS NULL", p).length ? w.workspace.persons.held(p) as string[] : []]));
    const done: string[] = [];
    for (let n = 0; n < 25; n++) {
      const before = rights(), by: any = r(3) ? pick([...enter.values()]) : () => owner; let actor: any; try { actor = by(); } catch { continue; }
      const id = pick(people), value = () => pick<any>([{ wish: pick(["books", "head", "temp", null]) }, { rank: pick(["books", "head", "temp"]) }, { left: !!r(2) }, { until: pick([null, "2026-01-01", "2099-01-01"]) }, { active: !!r(2) }]);
      const [op, input] = pick<[string, any]>([["update", { collection: "staff", id, data: value() }], ["update", { collection: "staff", id, data: { ...value(), ...value() } }], ["update", { collection: "staff", records: people.slice(0, 3).map((i) => ({ id: i, data: value() })) }],
        ["update", { collection: "claims", id: pick(claims), data: { sum: r(99) } }], ["update", { collection: "depts", id: c.d1, data: { name: `n${r(9)}` } }], ["lift", { id }], ["promote", { id, to: pick(["books", "temp"]) }], ["touch", { id: pick(claims) }], ["invite", { member: id }], ["delete", { collection: "staff", id: people[5] }], ["restore", { collection: "staff", id: people[5] }],
        ["undo", { change: done.at(-1 - r(3)) ?? "none" }], ["night", {}], ["decide", {}]]);
      let said = false, known: string[] = [], may = actor === owner;
      try {
        if (op === "night") { w.advance(864e5); do w.workspace.tick(); while (w.workspace.busy); may = false; actor = null; }
        else if (op === "decide") { const one = waits(w)[0]; if (!one) continue; known = JSON.stringify(one).match(/staf_\w+/g) ?? []; decide(c, one.change, !!r(4)); may = true; known = people; asked++; }
        else {
          let answer: any;
          known = op === "update" && input.collection === "staff" ? (input.records ?? [input]).map((x: any) => x.id) : [];
          try { answer = w.do(actor, op, input); } catch (e: any) { if (!e.details?.gives || !r(3)) throw e; answer = w.do(actor, op, { ...input, gives: e.details.gives }); known = Object.keys(e.details.gives); said = true; }
          if (answer.change && answer.state !== "waiting") done.push(answer.change);
        }
      } catch (e: any) { if (!e.code) throw e; refused++; }
      for (const [p, now] of rights()) for (const role of now) {
        if (before.get(p)!.includes(role)) continue;
        gains++;
        const text = `${seed}/${n}: ${p} got ${role} by ${op} ${JSON.stringify(input)} of ${actor?.id ?? "nobody"}`;
        assert.ok(known.includes(p), `${text}, who did not say so`);
        if (!may) {
          // Somebody who is no owner: one role of theirs has to allow all of it, and it is not themself.
          assert.notEqual(p, actor.id, text);
          const own = (actor.roles ?? [actor.role]) as string[];
          assert.ok(own.some((o) => !beyond([bp, { ...bp.roles[o], of: undefined, signIn: undefined, where: undefined }], [bp, { ...bp.roles[role], of: undefined, signIn: undefined, where: undefined }]).length), text);
        }
        if (!said && op === "update" && input.data) for (const f of ["rank"]) assert.ok(Object.hasOwn(input.data, f), `${text}: the role itself was not sent`);
      }
    }
  }
  assert.ok(gains > COUNT / 4 && asked && refused, `${gains} gains, ${asked} decided, ${refused} refused`);
});
