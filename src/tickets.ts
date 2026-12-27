import { randomBytes } from "node:crypto";
import type { Customers } from "./customers.ts";
import { fail } from "./errors.ts";
import { newSecret, same, sha256 } from "./ids.ts";
import type { Db } from "./sql.ts";
import { duration } from "./time.ts";
import type { Action, Actor, Blueprint, Data, Role, Row } from "./types.ts";

/** What this needs of the workspace. */
export interface Gate {
  readonly db: Db;
  readonly blueprint: Blueprint;
  readonly customers: Customers;
  time(): Date;
  roles(actor: Actor): Role[];
  raw(collection: string, id: unknown): Row | null;
  sign(text: string): string;
}

/** Whom an action lets in, worked out once its steps are done. */
export type Admitted = { of: string; id: string; with?: [collection: string, id: string] };

/** Longest a ticket may last, and a value that works once. */
export const TICKET_MAX = "400d";
export const ONE_TIME_MAX = "1d";

/**
 * How somebody from outside stays signed in. A program says once who it is, by an action that lets them in, and gets a ticket. From then on it sends the
 * ticket instead of a name, and what it stands for is looked up with every call. So it ends everywhere at once, whatever copies there are.
 * How they proved who they are is up to the program, now and with whatever comes later.
 */
export class Tickets {
  private readonly home: Gate;
  constructor(home: Gate) {
    this.home = home;
  }

  /** How long the tickets of somebody last, or null when they work with none. */
  lasting(speaker: Actor): number | null {
    const all = this.home.roles(speaker).flatMap((role) => (role.for && role.tickets ? [duration(role.tickets)!] : []));
    return all.length ? Math.min(...all) : null;
  }

  /** Makes a ticket. Only its SHA-256 stays here. */
  open(speaker: Actor, { of, id, with: along }: Admitted): Data | null {
    const lasts = this.lasting(speaker);
    if (lasts === null || !this.home.customers.spokenFor(speaker).includes(of) || !this.home.customers.who(of, id)) return null;
    const ticket = newSecret("tk");
    const now = this.home.time();
    const until = new Date(now.getTime() + lasts).toISOString();
    this.home.db.all("INSERT INTO tickets(id,speaker,collection,record,with_collection,with_record,at,until) VALUES(?,?,?,?,?,?,?,?)", sha256(ticket), speaker.id, of, id, along?.[0] ?? null, along?.[1] ?? null, now.toISOString(), until);
    return { ticket, until };
  }

  /** Whoever a ticket stands for at this moment. It is worth nothing without the key of the program it was given to. */
  holder(speaker: Actor, ticket: string): Actor {
    const over = () => fail("unauthorized", "This ticket is over", "They signed out, it ran out, or what it hung on is gone. Let them sign in again.");
    const id = sha256(ticket);
    const row = this.home.db.all("SELECT collection, record, with_collection, with_record FROM tickets WHERE id = ? AND speaker = ? AND until > ?", id, speaker.id, this.home.time().toISOString())[0];
    if (!row || this.lasting(speaker) === null) return over();
    const { collection, record, with_collection: along, with_record: by } = row as Record<string, string | null>;
    if (along) {
      const held = Object.hasOwn(this.home.blueprint.collections, along) ? this.home.raw(along, by) : null;
      if (!held || held.deletedAt) return over();
    }
    return { ...this.home.customers.behalfOf(speaker, collection!, record!), ticket: id };
  }

  /** Ends the one that was sent, or all of somebody. */
  end(of: string, id: string, only?: string): number {
    return this.home.db.all(`DELETE FROM tickets WHERE collection = ? AND record = ?${only ? " AND id = ?" : ""} RETURNING id`, of, id, ...(only ? [only] : [])).length;
  }

  // ---- Values that work once ----

  /** Whether this one has to bring a value: customers, and programs that speak for them. Members have confirmations of their own. */
  asked = (actor: Actor, action: Action | undefined): action is Action & { oneTime: string } => !!action?.oneTime && (actor.kind === "customer" || this.home.customers.spokenFor(actor).length > 0);

  /** Nothing is kept until it is used. It fits one action, one person and one ticket. */
  private mark = (actor: Actor, action: string, value: string, until: string) => this.home.sign(["one_time", action, actor.of ?? "", actor.id, actor.ticket ?? "", value, until].join("\n"));

  give(actor: Actor, action: string): Data {
    const until = this.home.time().getTime() + duration(this.home.blueprint.actions![action]!.oneTime!)!;
    const value = randomBytes(16).toString("base64url");
    return { oneTime: `${value}.${until}.${this.mark(actor, action, value, String(until))}`, until: new Date(until).toISOString() };
  }

  /** Uses a value up, in the change it is for: if that is refused, it can still be used. */
  use(actor: Actor, action: string, given: unknown) {
    const no = (hint: string) => fail("refused", "This has to be confirmed again", hint, undefined, { entry: "confirmAgain" });
    if (given === undefined) no(`Get a value from one_time with "action": "${action}", let the person confirm, and send it as oneTime.`);
    const [value = "", until = "", mark = ""] = String(given).split(".");
    if (!same(mark, this.mark(actor, action, value, until)) || !(Number(until) > this.home.time().getTime())) no("The value is too old, or was given for another action or another person.");
    if (!this.home.db.all("INSERT INTO spent(id,until) VALUES(?,?) ON CONFLICT DO NOTHING RETURNING id", sha256(value), new Date(Number(until)).toISOString()).length) no("The value was used already. Get a new one.");
  }

  tidy(now: string) {
    for (const table of ["tickets", "spent"]) this.home.db.all(`DELETE FROM ${table} WHERE until < ?`, now);
  }
}
