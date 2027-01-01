import assert from "node:assert/strict";
import { test } from "node:test";
import { call } from "../src/entry/ops.ts";
import type { Data } from "../src/common/types.ts";
import { dice } from "./dice.ts";
import { banto, inUse, open, owner } from "./helpers.ts";

// biome-ignore lint: tests do not need the exact shape of things
type Any = any;
const CLUBS = Number(process.env.SITE ?? 60);

/**
 * A club whose site speaks for its people, some of whom work there. banto changes the roles, several times in a row. Whatever goes through unasked may not let
 * the site do more than what the owner last agreed to. With heedless, what asks goes through as well, which shows that the test would notice.
 */
function growth(seed: number, heedless: boolean): string | null {
  const g = dice(seed);
  const lead = (): Any => ({
    of: "people", ...(g.chance(0.75) ? { signIn: true, ...(g.chance(0.3) ? { spokenFor: true } : {}) } : {}),
    where: g.one(["rank == 'lead'", "rank != 'guest'", "rank == 'lead' and name != 'x'"]),
    can: { books: true, ...(g.chance(0.5) ? { people: "read" } : {}) }, run: { pay: true, big: true },
  });
  const site = { for: "people" }, other = { can: { other: true } };
  const s: Any = open({
    name: "Club",
    collections: {
      people: { title: "name", fields: { name: { type: "text" }, rank: { type: "select", options: ["guest", "lead"], default: "guest" } } },
      other: { fields: { a: { type: "text" } } }, books: { fields: { sum: { type: "number" } } },
    },
    actions: { pay: { steps: [{ create: "books", set: { sum: 1 } }] }, big: { ask: true, steps: [{ create: "books", set: { sum: 2 } }] } },
    roles: { guest: { of: "people", can: { people: { read: { where: "id == actor.id", fields: ["name"] } } } }, lead: lead(), ...(g.chance(0.3) ? { aide: lead() } : {}), site: g.chance(0.8) ? site : other },
  } as Any);
  const w = s.workspace;
  s.do(owner, "save_member", { id: "web", role: "site", kind: "agent" });
  const { id } = s.do(owner, "create", { collection: "people", data: { name: "Lea", rank: "lead" } }).record;
  s.do(owner, "create", { collection: "books", data: { sum: 5 } });
  inUse(w);

  const tries: Record<string, [string, Data]> = {
    book: ["create", { collection: "books", data: { sum: 1 }, preview: true }], pay: ["pay", { preview: true }], big: ["big", { preview: true }],
    read: ["find", { collection: "books" }], people: ["find", { collection: "people", where: "rank == 'lead'" }],
  };
  const can = () => Object.entries(tries).filter(([, [op, input]]) => {
    try {
      const answer: Any = call(w, w.customers.behalf(w.people.member("web"), id), op, input);
      return op !== "find" || answer.records.length > 0;
    } catch (e) {
      assert.ok(!(e instanceof TypeError), String((e as Error).stack));
      return false;
    }
  }).map(([name]) => name);

  let may = can();
  const done: string[] = [], earlier = [w.rev];
  for (let k = 0; k < 6; k++) {
    const roles: Any = structuredClone(w.blueprint.roles);
    const name = g.one(Object.keys(roles).filter((r) => r !== "site" && r !== "guest"));
    const role = roles[name];
    const open = (r: Any) => (delete r.signIn, delete r.spokenFor, r);
    const ways: [string, () => unknown][] = [
      ["no signIn", () => open(role)], ["signIn", () => (role.signIn = true)], ["spokenFor", () => (role.spokenFor = true)], ["no spokenFor", () => delete role.spokenFor],
      ["no where", () => delete role.where], ["guest like it", () => (roles.guest = open(structuredClone(role)))], ["site speaks", () => (roles.site = site)], ["site does not", () => (roles.site = other)],
      ["another name", () => { delete roles[name]; roles[`r${k}`] = g.chance(0.5) ? open(role) : role; }],
    ];
    const back = g.chance(0.1) ? g.one(earlier) : null;
    const [what, change] = g.one(ways);
    if (back === null) change();
    done.push(back === null ? `${name}: ${what}` : `back to ${back}`);
    let answer: Any;
    try {
      answer = call(w, banto, "apply", back === null ? { blueprint: { ...w.blueprint, roles } } : { revision: back });
    } catch (e) {
      assert.ok(!(e instanceof TypeError), String((e as Error).stack));
      continue;
    }
    if (answer.state === "waiting") {
      if (!heedless && g.chance(0.75)) { call(w, banto, "withdraw", { change: answer.change }); continue; }
      w.requests.decide(owner, { change: answer.change, round: 1, approve: true }, "faceId");
      done.push("yes");
      if (!heedless) { may = can(); earlier.push(w.rev); continue; }
    }
    earlier.push(w.rev);
    const now = can(), more = now.filter((n) => !may.includes(n));
    if (more.length) return `seed ${seed}: the site can now ${more.join(", ")} after ${done.join("; ")}`;
    may = now;
  }
  return null;
}

test("however the roles change unasked, a site can do no more than the owner agreed to", () => {
  assert.deepEqual(Array.from({ length: CLUBS }, (_, i) => growth(i + 1, false)).filter(Boolean), []);
  assert.ok(Array.from({ length: 20 }, (_, i) => growth(i + 1, true)).some(Boolean), "it would be noticed");
});
