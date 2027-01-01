import type { Arrival } from "./arrival.ts";
import type { Importing, Imports } from "./batches.ts";
import type { Glimpse, Tx, WriteOptions } from "./change.ts";
import type { Basis, Change, Changes } from "./changes.ts";
import type { Cold } from "./cold.ts";
import type { Copy } from "./copy.ts";
import type { Design } from "./design.ts";
import type { Drafts } from "./drafts.ts";
import type { Eraser } from "./eraser.ts";
import type { Call, Events } from "./events.ts";
import type { Expiry } from "./expiry.ts";
import type { Node, Scope, Var } from "../sql/expr.ts";
import type { Lookup } from "../blueprint/fields.ts";
import type { Jobs } from "./jobs.ts";
import type { Links } from "./links.ts";
import type { Locks } from "./locks.ts";
import type { Subject } from "./overlap.ts";
import type { Back, Past } from "./past.ts";
import type { People } from "./people.ts";
import type { Persons } from "./persons.ts";
import type { Phones, Waiting } from "./phones.ts";
import type { Make, Post } from "./post.ts";
import type { Reads } from "./reads.ts";
import type { Requests } from "./requests.ts";
import type { Sight } from "../blueprint/rights.ts";
import type { Shelf } from "./shelf.ts";
import type { Pair } from "./similar.ts";
import type { Since } from "./since.ts";
import type { Db, Params, SqlRow, SqlValue } from "../sql/sql.ts";
import type { Stacks } from "./stacks.ts";
import type { Trial } from "./trial.ts";
import type { Action, Actor, Blueprint, Collection, Data, Field, Grant, Job, Role, Row, Trigger, Verb } from "../common/types.ts";

/** What the workspace gives its parts. Each part says which of it it uses, with Pick. */
export interface Core {
  action(name: string): Action;
  /** What they see of a record once it is written. */
  after(actor: Actor, collection: string, id: string): Data;
  apply(actor: Actor, input: Data, options: WriteOptions): Data;
  /** Whether their role lets them approve something about these. */
  approves(actor: Actor, subject: string[]): boolean;
  /** The collections with records in the archive. */
  readonly archived: ReadonlySet<string>;
  readonly arrival: Arrival;
  /** Someone who wrote earlier, with the role they have now. null when they are no longer a member. */
  asNow(who: Actor): Actor | null;
  /** Runs these actions in one change, without asking anybody. */
  aside(actor: Actor, op: string, reason: string | null, calls: (now: Date) => Call[]): void;
  /** Refuses unless what happens is what the person saw. */
  assertSame(basis: Basis, tx: Tx): void;
  /** Its address, for links. */
  readonly base: string;
  /** Runs a change that may leave broken what was broken before. */
  bearing<T>(run: (again: (tx: Tx) => Tx) => T): T;
  begin(actor: Actor, op: string, reason?: string | null, approver?: string | null): Tx;
  readonly blueprint: Blueprint;
  /** What people call whoever asked. */
  called(who: Actor, reader?: Actor | null): string;
  readonly changes: Changes;
  changesIn(tx: string, below: number | undefined, limit: number, among?: string): SqlRow[];
  cleaned(collection: string, changes: Data, look: Lookup): Data;
  readonly cold: Cold;
  collection(name: string): Collection;
  commit(tx: Tx): void;
  /** Ends a write, with all it set off, and compares it with what a person saw. */
  concluded(tx: Tx, reply: Data | (() => Data)): { result: Data };
  readonly copy: Copy;
  count(actor: Actor, collection: string, where?: string): number;
  countWrite(actor: Actor, op?: string, count?: number): void;
  createOne(tx: Tx, collection: string, data: Data, look: Lookup): string;
  readonly db: Db;
  decidedSince(from: string, connection: string): Data[];
  readonly design: Design;
  readonly drafts: Drafts;
  end(): Promise<void>;
  enforce(tx: Tx, collection: string, id: string, verb: Verb, grants: Grant[]): void;
  readonly eraser: Eraser;
  evaluate(sources: (string | Node)[], make: (params: Params) => Scope, record?: Subject): SqlValue[];
  readonly events: Events;
  exempt(actor: Actor, subject: string, approver: string | undefined): boolean;
  readonly expiry: Expiry;
  few: NonNullable<Scope["few"]>;
  file(actor: Actor, id: string): { name: string };
  /** The ids of those with a way in whom a condition holds for, 200 at most unless it says otherwise. */
  fits(collection: string, where: string | Node | undefined, most?: number | null): string[];
  fitting(grants: Grant[], make: (params: Params) => Scope, record?: { collection: string; id: string }): Grant[];
  /** Reads the blueprint again, after a transaction was taken back. */
  forget(): void;
  glimpse(actor: Actor, changes: Data[], stored?: boolean, counts?: (i: number) => boolean): (Glimpse | null)[];
  grants(actor: Actor, collection: string, verb: Verb): Grant[];
  /** The record and the input an entry of the blueprint calls its action with. */
  handed(trigger: Trigger & { id?: string }, make: Make, row?: Subject): { id?: string; input: Data };
  hear(message: string): Promise<string>;
  holds(condition: string | Node, make: (params: Params) => Scope, record?: Subject): boolean;
  readonly imports: Imports;
  importsSince(from: string, work: string): Importing[];
  invites(actor: Actor, collection: string): Grant[];
  isOwner(actor: Actor): boolean;
  readonly jobs: Jobs;
  /** Refuses a record that breaks a rule of its collection. */
  judge(tx: Tx, collection: string, id: string, data: Data, written: boolean): void;
  /** Who changed a record last, for a sentence. */
  lastBy(collection: string, id: string): string;
  /** Leaves a note for the next one with this role who works here. */
  leave(role: string, text: string): void;
  readonly links: Links;
  readonly locks: Locks;
  lookup(actor: Actor | null): Lookup;
  /** Hears of closed records that open, before they do. */
  loosen(tx: Tx, collection: string, ids: string[]): void;
  /** Makes a record with the rights of the blueprint. */
  make(tx: Tx, collection: string, data: Data): string;
  mayDecide(person: Actor, ask: Waiting): boolean;
  mayUndo(actor: Actor): boolean;
  /** Which of these conditions hold for each of these records, as they are or as they were. */
  meets(collection: string, conditions: (string | Node)[], ids: string[], was?: Map<string, Data>): Map<string, boolean[]>;
  member(id: string): Actor | null;
  /** There is more to send than one round takes. */
  more(): void;
  readonly name: string;
  namesIn(changes: Data[], reader?: Actor): Record<string, string>;
  need(actor: Actor, collection: string, verb: Verb): Grant[];
  /** One change for each record, from what it was to what it becomes. */
  net(tx: Tx): Data[];
  opName(op: string): string;
  over(collection: string, now: Date, vars?: Record<string, Var>, alias?: string): (params: Params) => Scope;
  readonly past: Past;
  /** Runs something and takes everything it wrote back, as if it were another time. */
  peek<T>(fn: () => T, at?: Date): T;
  readonly people: People;
  /** The people a role or the id of a member stands for, as this blueprint has it. */
  peopleNamed(bp: Blueprint, name: string): { id: string; phone: boolean }[];
  /** Does a change that was put aside. */
  perform(tx: Tx, c: Change): Data | (() => Data);
  readonly persons: Persons;
  readonly phones: Phones;
  /** Where somebody is a record who signs in. */
  placeOf(id: string): string | null;
  readonly post: Post;
  prepared(actor: Actor): Data[];
  previewFor(actor: Actor, preview: Data[], ran?: Set<string>): Data[];
  previewOf(tx: Tx): Data[];
  put(tx: Tx, collection: string, id: string, before: Row | null, after: Data | null): unknown;
  putBack(tx: Tx, back: Back, lost: Data[]): "done" | "way" | "stays" | "there";
  /** Runs SQL made from expressions. */
  query(sql: string, params: Params): SqlRow[];
  quotes(actor: Actor, place: string): boolean;
  raw(collection: string, id: unknown): Row | null;
  readAgain(): void;
  readable(actor: Actor, collection: string): Set<string>;
  readonly reads: Reads;
  /** One write to records, the way its operation does it. */
  redo(tx: Tx, op: string, input: Data, made?: string): Data | (() => Data);
  /** Points records to others, as new versions of them. */
  repoint(tx: Tx, collection: string, field: string, moves: { id: string; to: string | null }[]): void;
  readonly requests: Requests;
  /** Starts a job that did not work again. false when there is nothing to start. */
  retryJob(name: string, job: Job): boolean;
  /** The revision of the blueprint. */
  readonly rev: number;
  roles(actor: Actor): Role[];
  /** Every role that somebody has or will have. */
  rolesGiven(): Set<string>;
  rowsFor(limited: Actor | null, collection: string, ids: string[]): { id: string; data: Data }[];
  run(actor: Actor, input: Data, options: WriteOptions): Data;
  runGrants(actor: Actor, action: string): Grant[];
  runsWorkspace(actor: Actor): boolean;
  sees(actor: Actor, collection: string, id: string): Set<string>;
  select(actor: Actor, collection: string, clause: (params: Params, scope: Scope) => { where: string }): ({ id: string } & Data)[];
  settle(tx: Tx): unknown;
  settleMessage(id: string, attempts: number, error: string | null): void;
  settled(about: string): void;
  /** Whether they may see these prepared changes. */
  sharesPrepared(actor: Actor, id: string): boolean;
  readonly shelf: Shelf;
  sight(actor: Actor, collection: string): Sight | null;
  sign(text: string): string;
  /** What a change wrote that looks like something that was there. */
  similarTo(tx: Tx): Pair[];
  readonly since: Since;
  /** The language of a member. */
  speaks(member: string): string;
  readonly stacks: Stacks;
  store(tx: Tx, collection: string, before: Row, changes: Data, look: Lookup): unknown;
  /** The record someone wants to change, or a refusal. */
  target(tx: Tx, collection: string, id: string, version: unknown, grants: Grant[]): { row: Row; grants: Grant[] };
  /** Leaves a note for the AI under this name, or takes it away. */
  tell(about: string, text: string): void;
  time(): Date;
  titlesOf(reader: Actor | null, list: { collection: string; data: Data; may?: Set<string> }[]): string[];
  /** What there is to say of a request, asked for the round-th time, while it waits or once it was answered. */
  toldOf(change: string, round: number, waiting: boolean): Data | null;
  readonly trial: Trial;
  /** What is noted of the trial that goes on. Asked with every operation, so it is read along with the blueprint. */
  readonly trying: string | null;
  undoneBy(tx: string): string | null;
  /** Who alone may approve, or null for the owner, when it would be the one who asks. */
  unless(asker: Actor, by: SqlValue | string[] | undefined): string | string[] | null;
  /** Whether anything was ever written. */
  used(): boolean;
  /** What was given for these fields, as they take it, or a refusal. */
  valid(actor: Actor, fields: Record<string, Field>, input: Data): Data;
  visible(actor: Actor, collection: string, id: string): Data | null;
  waitingFor(actor: Actor, connection: string): Data[];
  /** Whom a change waits for, and why. */
  waitsFor(c: Change): Data;
  /** Goes on with the work soon, even if whoever began it hangs up. */
  wake(): void;
  /** Puts a record back to what it was before one change in the journal. */
  weigh(tx: Tx, changes: SqlRow[]): Back[];
  wordsFor(changes: Data[]): Record<string, { label: string; fields: Record<string, { label: string; type: string; labels?: Record<string, string> }> }>;
  /** Does what is due in the copy, where it does not wake by itself. */
  work?(): Promise<void>;
  writable(actor: Actor, collection: string, grants: Grant[], data: Data): Grant[];
  write(actor: Actor, op: string, input: Data, options: WriteOptions, fn: (tx: Tx) => Data | (() => Data), approver?: string | null): Data;
  readonly zone: string;
}
