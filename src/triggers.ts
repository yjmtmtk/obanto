import { EVERY, eventOf, KINDS } from "./events.ts";
import { scheduleProblems } from "./schedule.ts";
import { type Check, NAME, targeted } from "./shape.ts";
import { DAY, duration, MINUTE } from "./time.ts";
import type { Job, When } from "./types.ts";

/** Whether what runs by the clock is written as it may be. */
export function jobs({ bp, bad, shape, entries }: Check) {
  for (const [name, value] of entries("jobs", bp.jobs, NAME)) {
    const at = `jobs.${name}`;
    if (!shape(at, value, { every: "string", at: "any", days: "any", missed: "string", run: "string", where: "string", input: "object" }, ["run"])) continue;
    const job = value as unknown as Job;
    for (const [key, message] of scheduleProblems(job)) bad(key ? `${at}.${key}` : at, message);
    const action = bp.actions?.[job.run];
    if (!action) bad(`${at}.run`, "there is no such action");
    else if (!!action.on !== (job.where !== undefined)) bad(`${at}.where`, "is required for an action with on, and not allowed without");
  }
}

/** Whether what runs when something happens is written as it may be. */
export function when(check: Check) {
  const { bp, bad, shape, entries } = check;
  for (const [name, value] of entries("when", bp.when, NAME)) {
    const at = `when.${name}`;
    if (!shape(at, value, { on: "any", if: "string", run: "string", id: "string", input: "object", after: "string" }, ["on", "run"])) continue;
    const { on, run, id, after } = value as unknown as When;
    const action = bp.actions?.[run];
    const places: string[] = [];
    const sorts = new Set<string>();
    for (const event of [on].flat()) {
      const [collection, verb, more] = String(event).split(".");
      const other = eventOf(String(event));
      if (other ? other.collection !== undefined && other.collection !== EVERY && !bp.collections[other.collection] : !bp.collections[collection!] || !["create", "update", "delete"].includes(verb!) || more) {
        bad(`${at}.on`, `there is no event "${event}" (such as bookings.create, bookings.export, *.export for every collection, ${Object.values(KINDS).flatMap((k) => ("within" in k ? [] : k.events)).join(", ")})`);
        continue;
      }
      sorts.add(other?.kind ?? "change");
      if (!other || other.collection) places.push(collection!);
      if (verb === "delete" && !other && id === undefined && action?.on) bad(`${at}.id`, "is required: a record that was just deleted cannot be worked on");
      if (other && !other.record && other.collection !== EVERY && id === undefined && action?.on) bad(`${at}.id`, `is required: ${event} is not about one record of ${action.on}`);
      if (other?.kind === "reading") {
        const all = other.collection === EVERY ? Object.values(bp.collections) : [bp.collections[collection!]!];
        if (!all.some(({ reads }) => typeof reads === "object" && (reads.limit !== undefined || reads.tell !== undefined))) bad(`${at}.on`, `never happens: ${other.collection === EVERY ? "a collection" : `collections.${collection}`} needs reads with tell or limit`);
      }
      if (action?.ask && other?.kind === "out") bad(`${at}.run`, `asks a person, and nobody can wait for that while something is being ${verb === "open" ? "opened" : "exported"}. Refuse it with require, or run an action without ask`);
      if (action?.ask && other?.kind === "ask") bad(`${at}.run`, "asks a person itself, and that could go on without end. Run an action without ask");
    }
    if (sorts.size > 1) bad(`${at}.on`, "has events of different kinds, which know different things. Write one entry for each");
    if (new Set(places).size > 1) bad(`${at}.on`, "must be about one collection. Write one entry for each");
    const waits = [on].flat().every((e) => e === "ask.wait");
    if (waits ? !(after && duration(after)! >= MINUTE && duration(after)! <= 90 * DAY) : after !== undefined) bad(`${at}.after`, waits ? 'is required: how long it has waited by then, such as "3d". 1m to 90d' : "only goes with ask.wait");
    if (!action || (sorts.size === 1 && places.length)) targeted(check, at, run, id, places);
    else if (id !== undefined || !action.on) targeted(check, at, run, id);
  }
}
