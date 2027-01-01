import { appName } from "./actors.ts";
import { fail } from "./errors.ts";
import type { Var } from "./expr.ts";
import type { Make } from "./post.ts";
import type { Subject } from "./overlap.ts";
import type { SqlValue } from "./sql.ts";
import type { Actor, Blueprint, Data, Role, Row } from "./types.ts";

/** What this needs of the workspace. */
export interface Counterpart {
  readonly blueprint: Blueprint;
  time(): Date;
  roles(actor: Actor): Role[];
  visible(actor: Actor, collection: string, id: string): Data | null;
  raw(collection: string, id: unknown): Row | null;
  /** Where somebody is a record who signs in. */
  placeOf(id: string): string | null;
  over(collection: string, now: Date, vars?: Record<string, Var>, alias?: string): Make;
  evaluate(sources: string[], make: Make, record?: Subject): SqlValue[];
  titlesOf(reader: Actor | null, list: { collection: string; data: Data }[]): string[];
}

/**
 * People from outside who are records of the workspace, such as the customers of a shop. They stand beside the members: rights, limits and the journal go by
 * them in the same way, but they have no key, approve nothing and run nothing. Who they are says a program that was given `for`, such as a website they
 * signed in to. Another way in for them would end in who() just the same.
 */
export class Customers {
  private readonly home: Counterpart;
  constructor(home: Counterpart) {
    this.home = home;
  }

  /** Somebody with the roles they have at this moment. null when there is no such record, or no role fits it. */
  who(collection: string, id: string): Actor | null {
    const of = Object.entries(this.home.blueprint.roles ?? {}).filter(([, role]) => role.of === collection);
    if (!of.length) return null;
    const record = this.home.raw(collection, id);
    if (!record || record.deletedAt) return null;
    const wheres = of.flatMap(([, role]) => role.where ?? []);
    const met = this.home.evaluate(wheres, this.home.over(collection, this.home.time()), { collection, id });
    let i = 0;
    const roles = of.filter(([, role]) => !role.where || met[i++] === 1).map(([name]) => name);
    // Whatever is written down about them holds the id only, so that erasing the record is enough to forget them. called() gives the name.
    return roles.length ? { id, name: id, role: roles[0]!, ...(roles.length > 1 ? { roles } : {}), kind: "customer", of: collection, outside: true } : null;
  }

  /** The collection of those somebody may speak for. */
  spokenFor = (actor: Actor): string | null => this.home.roles(actor).find((role) => role.for)?.for ?? null;

  /** Somebody a program speaks for. From here on it is them who acts, with their rights and none of the program. */
  behalf(speaker: Actor, id: string): Actor {
    const collection = this.spokenFor(speaker);
    if (!collection) return fail("forbidden", "This key speaks for nobody else", 'A role with "for" and the name of a collection may do that. Without the header Obanto-For, the key acts for itself.');
    return { ...this.known(collection, id), app: appName(speaker.name) };
  }

  /** Somebody of this collection, or a refusal. */
  known = (collection: string, id: string): Actor =>
    this.who(collection, id) ?? fail("forbidden", `Nobody with the id "${id.slice(0, 80)}" in ${collection} may do anything here now`, "The record is not there, or fits none of the roles of this collection.");

  /** What people call somebody, as far as a reader sees it. */
  called(actor: Actor, reader: Actor | null = null): string {
    const { id, name } = actor;
    const of = actor.of ?? (actor.kind === "person" || actor.kind === "agent" ? this.home.placeOf(id) : null);
    if (!of || !this.home.blueprint.collections[of] || (reader && !this.home.visible(reader, of, id))) return name;
    const record = this.home.raw(of, id);
    return (record && !record.deletedAt && this.home.titlesOf(reader, [{ collection: of, data: record.data }])[0]) || name;
  }
}

/** What is odd about the roles of customers: one they could give themselves. */
export function chosenRoles(bp: Blueprint, uses: { at: string; collection: string; field: string }[], writes: (role: Role, collection: string, field: string) => boolean): string[] {
  const roles = Object.entries(bp.roles ?? {});
  return [...new Set(uses.flatMap(({ at, collection, field }) => {
    const role = /^roles\.(\w+)\.where$/.exec(at)?.[1];
    // Of those who sign in themselves it is seen to with every change. See src/persons.ts.
    return role && !bp.roles![role]!.signIn ? roles.filter(([, r]) => r.of && writes(r, collection, field)).map(([who]) => `Whoever has the role ${who} can write ${field} of ${collection}, which decides who has the role ${role}. Take the field out of what they write.`) : [];
  }))];
}
