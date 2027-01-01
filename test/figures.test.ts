import assert from "node:assert/strict";
import { test } from "node:test";
import { hearing } from "../src/core/figures.ts";
import type { Data } from "../src/common/types.ts";
import { dice } from "./dice.ts";
import { open, owner, refuses } from "./helpers.ts";

/** Entries of when that compare a total or a formula with how it was: they hear of it wherever it was moved. */

const tours = (more: Data = {}): Data => ({
  name: "Tours", timezone: "Asia/Tokyo",
  collections: {
    tours: {
      fields: {
        name: { type: "text" }, capacity: { type: "number" },
        booked: { type: "rollup", from: "bookings", via: "tour", op: "sum", field: "seats", where: "state == 'ok'" },
        waiting: { type: "rollup", from: "bookings", via: "tour", op: "count", where: "state == 'wait'" },
        left: { type: "formula", expr: "capacity - booked" },
      },
      rules: [{ check: "left >= 0", message: "Full" }],
    },
    bookings: { fields: { tour: { type: "ref", to: "tours" }, seats: { type: "number" }, state: { type: "select", options: ["ok", "wait", "off"], default: "ok" } } },
    log: { fields: { tour: { type: "text" }, was: { type: "number" }, now: { type: "number" }, full: { type: "boolean" } } },
  },
  actions: {
    fill: { on: "tours", steps: [{ find: "bookings", as: "next", where: "tour == target.id and state == 'wait' and seats <= target.left", sort: "createdAt" }, { if: "next.id != null", update: "bookings", where: "id == next.id", set: { state: "ok" } }] },
    note_down: { input: { tour: { type: "text" }, was: { type: "number" }, now: { type: "number" } }, steps: [{ create: "log", set: { tour: "=input.tour", was: "=input.was", now: "=input.now" } }] },
    book: { input: { tour: { type: "ref", to: "tours" } }, steps: [{ create: "bookings", set: { tour: "=input.tour", seats: 1 } }, { create: "bookings", set: { tour: "=input.tour", seats: 1 } }] },
  },
  when: { fill: { on: "tours.update", if: "left > before.left and waiting > 0", run: "fill" } },
  ...more,
});
function start(more?: Data) {
  const s = open(tours(more));
  const make = (collection: string, data: Data) => (s.do(owner, "create", { collection, data }).record as Data).id as string;
  const rows = (collection: string) => (s.do(owner, "find", { collection, limit: 500 }).records as Data[]);
  return { ...s, make, rows };
}
const noted = (when: Data = {}) => ({ when: { note: { on: "tours.update", if: "left != before.left", run: "note_down", input: { tour: "=name", was: "=before.left", now: "=left" }, ...when } } });

test("who waits gets the seat, whichever way it gets free", () => {
  const ways: Record<string, (s: ReturnType<typeof start>, at: { tour: string; other: string; booking: string }) => void> = {
    cancelled: (s, { booking }) => s.do(owner, "update", { collection: "bookings", id: booking, data: { state: "off" } }),
    deleted: (s, { booking }) => s.do(owner, "delete", { collection: "bookings", id: booking }),
    moved: (s, { booking, other }) => s.do(owner, "update", { collection: "bookings", id: booking, data: { tour: other } }),
    fewer: (s, { booking }) => s.do(owner, "update", { collection: "bookings", id: booking, data: { seats: 1 } }),
    "a larger bus": (s, { tour }) => s.do(owner, "update", { collection: "tours", id: tour, data: { capacity: 3 } }),
  };
  for (const [name, free] of Object.entries(ways)) {
    const s = start();
    const [tour, other] = [s.make("tours", { name: "A", capacity: 2 }), s.make("tours", { name: "B", capacity: 9 })];
    const booking = s.make("bookings", { tour, seats: 2 });
    const next = s.make("bookings", { tour, seats: 1, state: "wait" });
    const state = () => (s.do(owner, "get", { collection: "bookings", id: next }).record as Data).state;
    assert.equal(state(), "wait");
    free(s, { tour, other, booking });
    assert.equal(state(), "ok", name);
    // It is part of the change, so it goes back with it.
    s.do(owner, "undo", { change: (s.do(owner, "changes", {}).changes as Data[])[0]!.change });
    assert.equal(state(), "wait", name);
  }
});

test("it hears once for a change, from how it was before all of it, and not when nothing comes of it", () => {
  const s = start(noted());
  const tour = s.make("tours", { name: "A", capacity: 9 });
  const log = () => s.rows("log").map((r) => [r.was, r.now]);
  assert.deepEqual(log(), [], "a new record was nothing else before");
  s.do(owner, "book", { tour });
  assert.deepEqual(log(), [[9, 7]]);
  s.make("bookings", { tour, seats: 3, state: "wait" });
  s.do(owner, "update", { collection: "tours", id: tour, data: { name: "B" } });
  assert.equal(log().length, 1);
  const preview = s.do(owner, "book", { tour, preview: true });
  assert.match(JSON.stringify(preview), /"log"/, "a preview shows what follows");
  assert.equal(log().length, 1);
});

test("before. names what an entry needs: without it, a computed field is not listened to, and a deleted record still has it", () => {
  const plain = start(noted({ if: "left < 5", input: { tour: "=name" } }));
  const tour = plain.make("tours", { name: "A", capacity: 5 });
  plain.make("bookings", { tour, seats: 1 });
  assert.equal(plain.rows("log").length, 0);

  // It may also stand in input alone.
  const bare = start(noted({ if: "capacity > 0" }));
  bare.make("bookings", { tour: bare.make("tours", { name: "A", capacity: 5 }), seats: 1 });
  assert.deepEqual(bare.rows("log").map((r) => [r.was, r.now]), [[5, 4]]);

  const gone = start(noted({ on: "tours.delete", if: "before.left > 0", input: { tour: "=before.name", was: "=before.left" } }));
  gone.do(owner, "delete", { collection: "tours", id: gone.make("tours", { name: "A", capacity: 5 }) });
  assert.deepEqual(gone.rows("log").map((r) => [r.tour, r.was]), [["A", 5]]);
});

test("before has the kind the field has", () => {
  const s = start();
  const no = (patch: Data, message: RegExp) => assert.match(JSON.stringify(refuses("invalid", () => s.do(owner, "apply", { patch })).details), message);
  no({ when: { fill: { if: "before.left == 'many'" } } }, /cannot be compared/);
  no({ when: { fill: { if: "before.lefts > left" } } }, /has no lefts/);
  // A confirmation looks at what is written only.
  no({ collections: { tours: { ask: { update: "before.left > left" } } } }, /before has no left/);
  s.do(owner, "apply", { patch: { collections: { tours: { fields: { first: { type: "rollup", from: "bookings", via: "tour", op: "min", field: "createdAt" }, full: { type: "formula", expr: "left == 0" } } } } } });
  s.do(owner, "apply", { patch: { when: { note: { on: "tours.update", if: "full and not before.full and before.first < now() and date(first) == '2026-12-23'", run: "note_down", input: { tour: "=name" } } } } });
  const tour = s.make("tours", { name: "A", capacity: 2 });
  s.make("bookings", { tour, seats: 1 });
  s.advance(1000);
  s.make("bookings", { tour, seats: 1 });
  assert.equal(s.rows("log").length, 1);
});

test("two that move each other come to an end, and an import says what it did not set off", () => {
  const s = start({ actions: { more: { on: "tours", steps: [{ create: "bookings", set: { tour: "=target.id", seats: 1 } }] } }, when: { more: { on: "tours.update", if: "booked > before.booked", run: "more" } } });
  const tour = s.make("tours", { name: "A", capacity: 9 });
  s.make("bookings", { tour, seats: 1 });
  assert.equal(s.rows("bookings").length, 2);
  assert.deepEqual(hearing(s.workspace.blueprint, "bookings"), ["more"]);
  assert.deepEqual(hearing(s.workspace.blueprint, "log"), []);
});

test("whoever moves a figure needs no right to it, nor to what follows", () => {
  const s = start({ ...noted(), roles: { clerk: { can: { bookings: true, tours: { read: { fields: ["name"] } } } } } });
  const tour = s.make("tours", { name: "A", capacity: 9 });
  const answer = s.do(s.member("mika", "clerk"), "create", { collection: "bookings", data: { tour, seats: 1 } });
  assert.deepEqual(s.rows("log").map((r) => [r.was, r.now]), [[9, 8]]);
  assert.doesNotMatch(JSON.stringify(answer), /log|left/);
});

/** Totals of totals, along references, through links that move by themselves, over fields with several values, and with records that close. */
const web = (): Data => {
  const collections: Record<string, Data> = {
    regions: { fields: { tax: { type: "number" }, income: { type: "rollup", from: "tours", via: "region", op: "sum", field: "worth" }, top: { type: "rollup", from: "tours", via: "region", op: "max", field: "booked" } } },
    tours: {
      lock: { when: "closed == true", with: ["bookings.tour"], except: ["guides"] },
      fields: {
        region: { type: "ref", to: "regions" }, guides: { type: "ref", to: "guides", multiple: true }, price: { type: "number" }, closed: { type: "boolean" },
        booked: { type: "rollup", from: "bookings", via: "tour", op: "sum", field: "seats", where: "state == 'ok'" },
        paid: { type: "rollup", from: "bookings", via: "tour", op: "sum", field: "cost" },
        worth: { type: "formula", expr: "booked * price * (1 + coalesce(region.tax, 0))" },
      },
    },
    guides: { fields: { name: { type: "text" }, people: { type: "rollup", from: "tours", via: "guides", op: "sum", field: "booked" }, tours: { type: "rollup", from: "tours", via: "guides", op: "count" } } },
    bookings: {
      fields: {
        tour: { type: "ref", to: "tours" }, day: { type: "number" }, seats: { type: "number" }, state: { type: "select", options: ["ok", "off"] },
        rate: { type: "ref", to: "rates", match: "day <= this.day and kind == this.state", sort: "-day" },
        cost: { type: "formula", expr: "seats * coalesce(rate.amount, 1)" }, where: { type: "formula", expr: "coalesce(tour.region.tax, 0)" },
      },
    },
    rates: { fields: { kind: { type: "select", options: ["ok", "off"] }, day: { type: "number" }, amount: { type: "number" }, used: { type: "rollup", from: "bookings", via: "rate", op: "count" } } },
  };
  const figures = Object.entries(collections).flatMap(([c, { fields }]) => Object.entries(fields as Data).flatMap(([f, d]) => (["rollup", "formula"].includes((d as Data).type as string) ? [[c, f] as const] : [])));
  return {
    name: "Web",
    collections: { ...collections, log: { fields: { what: { type: "text" }, was: { type: "number" }, now: { type: "number" } } } },
    actions: {
      note_down: { input: { what: { type: "text" }, was: { type: "number" }, now: { type: "number" } }, steps: [{ create: "log", set: { what: "=input.what", was: "=input.was", now: "=input.now" } }] },
      several: { on: "tours", input: { price: { type: "number" }, seats: { type: "number" }, region: { type: "ref", to: "regions" } }, steps: [
        { update: "bookings", where: "tour == target.id", set: { seats: "=input.seats" } }, { set: { price: "=input.price", region: "=input.region" } },
        { create: "bookings", set: { tour: "=target.id", day: 3, seats: 2, state: "ok" } }, { update: "rates", where: "day == 2", set: { amount: "=input.price" } },
      ] },
    },
    when: Object.fromEntries(figures.map(([c, f]) => [`${c}_${f}`, { on: `${c}.update`, if: `${f} != before.${f}`, run: "note_down", input: { what: `='${f} ' & id`, was: `=before.${f}`, now: `=${f}` } }])),
  };
};

test("in made-up changes, exactly those are heard whose figure is another one than before", () => {
  const rounds = Number(process.env.FIGURES ?? 150);
  for (const seed of [1, 2, 3]) {
    const d = dice(seed);
    const s = open(web());
    const names = ["regions", "tours", "guides", "bookings", "rates"] as const;
    const all = (c: string) => s.do(owner, "find", { collection: c, limit: 500 }).records as Data[];
    const some = (c: string) => d.one([null, ...all(c).map((r) => r.id as string)]);
    const data = (c: (typeof names)[number]): Data => ({
      regions: () => ({ tax: d.upTo(4) / 4 }), guides: () => ({ name: "g" }), rates: () => ({ kind: d.one(["ok", "off"]), day: d.upTo(5), amount: d.upTo(5) }),
      tours: () => ({ region: some("regions"), guides: [...new Set([some("guides"), some("guides")].filter(Boolean))], price: d.upTo(5), closed: d.chance(0.3) }),
      bookings: () => ({ tour: some("tours"), day: d.upTo(5), seats: d.upTo(4), state: d.one(["ok", "off"]) }),
    })[c]();
    const figures = () => new Map(names.flatMap((c) => all(c).flatMap((r) => Object.entries(s.workspace.blueprint.collections[c]!.fields).flatMap(([f, def]) => (def.type === "rollup" || def.type === "formula" ? [[`${f} ${r.id as string}`, r[f] ?? null] as const] : [])))));
    for (const c of names) for (let i = 0; i < 3; i++) s.do(owner, "create", { collection: c, data: { ...data(c), ...(c === "tours" ? { closed: false } : {}) } });
    let done = 0;
    let heard = 0;
    for (let i = 0; i < rounds; i++) {
      const before = figures();
      const logged = new Set(all("log").map((r) => r.id));
      const c = d.one(names);
      const id = d.one(all(c))?.id;
      const what = d.upTo(6);
      try {
        if (what === 0) s.do(owner, "create", { collection: c, data: data(c) });
        else if (what === 1 && id) s.do(owner, "delete", { collection: c, id });
        else if (what === 2 && all("tours").length) s.do(owner, "several", { id: d.one(all("tours")).id, price: d.upTo(5), seats: d.upTo(4), region: some("regions") });
        else if (id) {
          const whole = data(c);
          const only = d.one(Object.keys(whole));
          s.do(owner, "update", { collection: c, id, data: d.chance(0.5) ? whole : { [only]: whole[only] } });
        }
        done++;
      } catch (e) {
        if (!["refused", "conflict"].includes((e as { code: string }).code)) throw e;
      }
      const after = figures();
      const expected = [...before].filter(([key, was]) => after.has(key) && after.get(key) !== was).map(([key, was]) => `${key}: ${String(was)} to ${String(after.get(key))}`).sort();
      const found = (s.do(owner, "find", { collection: "log", limit: 200, sort: "-createdAt" }).records as Data[]).filter((r) => !logged.has(r.id)).map((r) => `${r.what as string}: ${String(r.was ?? null)} to ${String(r.now ?? null)}`).sort();
      assert.deepEqual(found, expected, `seed ${seed}, round ${i}: ${what} ${c}`);
      heard += found.length;
      for (const r of all("log")) s.workspace.db.all(`DELETE FROM "c_log" WHERE id = ?`, String(r.id));
    }
    assert.ok(done > rounds / 3 && heard > rounds / 3, `${done} done, ${heard} heard`);
  }
});
