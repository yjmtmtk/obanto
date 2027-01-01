import { rolesOf } from "./actors.ts";
import { fail } from "./errors.ts";
import { namesSaid } from "./expr.ts";
import type { Problem } from "./fields.ts";
import { beyond } from "./rights.ts";
import type { Db } from "./sql.ts";
import { ended, spansOf } from "./terms.ts";
import type { Actor, Blueprint, Data, Role } from "./types.ts";

/**
 * Members who bring in others without the owner, called hosts here, and those they brought in, their guests.
 *
 * The owner decides once, by giving a role invite: whom, and how many. From then on a host gives codes, changes and stops their own guests, and nobody is
 * asked. What makes that safe holds by the blueprint and not by a check in time: a role that can be given this way may do nothing that the role of its host
 * may not, also after either of them changes, and it invites nobody itself.
 *
 * Whatever could make a guest more than that still asks the owner: a link that registers a device, a new way in for somebody who is in already, since that
 * would let the host pass for them, and letting back in who was stopped.
 */

/** Where a role that can be given by a host may do more than that host. Asked once it is written out what the roles read. */
export function beyondHosts(bp: Blueprint): Problem[] {
  const named = Object.entries({ ...bp.collections, ...bp.actions }).flatMap(([at, { approver }]) => (approver ? [[at, namesSaid(approver)] as const] : []));
  return Object.entries(bp.roles ?? {}).flatMap(([name, role]) => Object.keys(role.invite ?? {}).flatMap((guest) => {
    const more = [
      ...beyond([bp, role], [bp, bp.roles![guest]!]),
      ...named.filter(([, who]) => who.includes(guest) && !who.includes(name)).map(([at]) => `approving ${at}`),
    ];
    return more.length ? [{ field: `roles.${name}.invite.${guest}`, message: `${guest} may do more than ${name}: ${more.join(", ")}. Whoever invites gives no more than they have. Take it from ${guest}, or give it to ${name} too; a condition has to be there in the same words, such as "<theirs> or <that of ${guest}>"` }] : [];
  }));
}

/** What this needs of the workspace. */
export interface Hall {
  readonly db: Db;
  readonly blueprint: Blueprint;
  time(): Date;
  roles(actor: Actor): Role[];
  runsWorkspace(actor: Actor): boolean;
}

export class Hosts {
  private readonly home: Hall;
  constructor(home: Hall) {
    this.home = home;
  }

  /** How many of each role somebody may have in. Empty for whoever brings in nobody. The owner needs no such right. */
  private most(actor: Actor): Map<string, number> {
    const most = new Map<string, number>();
    if (actor.kind !== "public" && actor.kind !== "customer" && !this.home.runsWorkspace(actor))
      for (const { invite } of this.home.roles(actor)) for (const [role, n] of Object.entries(invite ?? {})) most.set(role, Math.max(n, most.get(role) ?? 0));
    return most;
  }

  is = (actor: Actor): boolean => this.most(actor).size > 0;

  /** The roles somebody has or will have. */
  private held = (row: Data): string[] => {
    const at = this.home.time().toISOString();
    return [...new Set(spansOf(row).filter((s) => !ended(s, at)).map((s) => s.role))];
  };

  /** The guests of somebody who were not stopped. */
  guests = (id: string): Data[] => this.home.db.all("SELECT * FROM members WHERE invited_by = ? AND disabled = 0 ORDER BY created_at, id", id);

  /** Who brought somebody in, if it was not the owner. */
  of = (id: string): string | null => (this.home.db.all("SELECT invited_by FROM members WHERE id = ?", id)[0]?.invited_by as string | null | undefined) ?? null;

  /** How many more of each role there is room for. */
  room(actor: Actor, but?: string): Record<string, number> {
    const most = this.most(actor);
    if (!most.size) return {};
    const held = this.guests(actor.id).filter((g) => g.id !== but).flatMap(this.held);
    return Object.fromEntries([...most].map(([role, n]) => [role, Math.max(0, n - held.filter((r) => r === role).length)]));
  }

  /**
   * Whether this host may do that with this person, now and by themselves. Refuses what they never may, and answers whether the owner has to be asked.
   * row is the person as they are, undefined for someone new.
   */
  judge(actor: Actor, id: string, row: Data | undefined, input: Data, back = false): { ask: boolean } {
    const room = this.room(actor, id);
    const may = Object.keys(room);
    const mine = !row || (row.invited_by === actor.id && this.held(row).every((role) => may.includes(role)));
    if (!may.length || !mine) return fail("forbidden", may.length ? `"${id}" is not somebody you brought in, or has more than you can give now` : "Only the owner invites others", may.length ? "You can invite people who are new here, and change, stop and invite again those you invited yourself. Anything else is for the owner." : "You can ask for your own person: send only device: true, or nothing for another AI of theirs.");
    if (input.kind !== undefined && input.kind !== "person") return fail("forbidden", "You can bring in people only", "A key for a program is made by the owner.");
    // What the blueprint says of somebody by their id would be theirs at once, such as being the one who approves.
    if (!row && new RegExp(`["']${id}["']`).test(JSON.stringify(this.home.blueprint))) return fail("refused", `The id "${id}" means something here already`, "Choose another id for them.");
    const given = ((input.roles as unknown[] | undefined) ?? (input.role === undefined ? [] : [input.role])).map(String);
    const wide = given.filter((role) => !may.includes(role));
    if (wide.length) return fail("forbidden", `You cannot give the role ${wide.map((r) => `"${r}"`).join(", ")}`, `You can give: ${may.join(", ")}`);
    const full = input.disabled === true ? undefined : (given.length ? given : row ? this.held(row) : []).find((role) => !room[role]);
    if (full !== undefined) return fail("refused", `You have as many people with the role "${full}" as you may`, "Stop somebody you invited who has left, with save_member and disabled: true, or ask the owner.");
    return { ask: back || (!!row?.disabled && input.disabled !== true) };
  }

  /** Whether somebody has ever been in, by an AI or a device. Whoever gets a code for them now would pass for them. */
  entered = (id: string): boolean =>
    this.home.db.all("SELECT 1 FROM keys WHERE member = ?1 AND scope NOT IN ('join', 'connect') UNION ALL SELECT 1 FROM passkeys WHERE member = ?1 LIMIT 1", id).length > 0;

  /** What to say of somebody who no longer brings in anyone, when those they brought in are still there. */
  left(host: { id: string; role: string; roles?: string[]; disabled: boolean }): string[] {
    const guests = this.guests(host.id);
    const still = !host.disabled && rolesOf(host as unknown as Actor).some((role) => this.home.blueprint.roles?.[role]?.invite);
    return guests.length && !still ? [`"${host.id}" had invited ${guests.map((g) => `${String(g.name)} (${String(g.id)})`).join(", ")}. They stay in, and only the owner can change or stop them now. Tell your person, who may want to go through them.`] : [];
  }
}
