import type { Core } from "./core.ts";
import { appName, PUBLIC, rolesOf, SYSTEM_ACTOR } from "../common/actors.ts";
import { connectedMs, invitedMs, SESSION, SESSION_MAX } from "../blueprint/blueprint.ts";
import type { Tx } from "./change.ts";
import { fail, failTo } from "../common/errors.ts";
import { column, table } from "../sql/expr.ts";
import { newId, newSecret, sha256 } from "../common/ids.ts";
import { grantOf, runOf, VERBS } from "../blueprint/rights.ts";
import { recall, remember } from "../sql/sql.ts";
import { DAY, duration, HOUR } from "../common/time.ts";
import type { Actor, Data, Kind } from "../common/types.ts";

const MEMBER_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const INVITE_MAX = 20;
/** How long the code works that somebody's AI makes for their next one. They are sitting there, so it is short: whoever else gets hold of it has little time. */
const NEXT_MS = HOUR;
/** For how long a use of a connection may go unnoted, so that not every call writes. */
const unnoted = (ms: number) => Math.min(DAY, ms / 24);
/** What the owner is called until somebody says their name. */
export const UNNAMED = "Owner";
/** How long a sign-in to an app lasts unless it says otherwise. */
const APP_STAY = "1d";

/** The roles that come with every workspace. */
const RUNS = ["owner", "banto"];
/** The roles in a row of members. Until 0.60 a role could end there. Where it did, the row names none, and whoever it is stays out. */
const rolesIn = ({ role, roles }: Data): string[] => (roles ? (JSON.parse(String(roles)) as string[]) : role ? [String(role)] : []);
/** Asked with an earlier version, for a time only. Without its end it would be more than what somebody agreed to. */
const endless = (input: Data) => void (input.terms !== undefined && fail("refused", "A role of a member has no end any more", "People who work here are records: write the last day into theirs."));
const having = (roles: string[]) => ({ role: roles[0]!, ...(roles.length > 1 ? { roles } : {}) });

/** What this needs of the workspace. */
export type House = Pick<Core, "db" | "blueprint" | "zone" | "time" | "begin" | "commit" | "roles" | "runsWorkspace" | "opName" | "called" | "persons">;

/** What a change of people adds to: the notes in the journal. */
type Noted = Pick<Tx, "notes" | "asks" | "now" | "id" | "actor" | "approver" | "gives" | "given">;

/**
 * Members, which are the owner, whoever runs the workspace and programs, and the keys and devices of all who work here, and which conversations of theirs are open. Who may change them is decided by the workspace.
 * Everybody else is a record (persons.ts). Members from before 0.61 who are people with another role go on as they were, but there are no new ones.
 */
export class People {
  private readonly home: House;
  constructor(home: House) {
    this.home = home;
  }
  private get db() {
    return this.home.db;
  }

  private get at() {
    return this.home.time().toISOString();
  }

  /** Somebody with the roles they have at this moment. Without any they are out. */
  member(id: string, as?: Kind): Actor | null {
    const r = this.row(id);
    if (!r || r.disabled) { const who = r ? null : this.home.persons.who(id); return who && { ...who, ...(as ? { kind: as } : {}) }; }
    const roles = rolesIn(r);
    return roles.length ? { id, name: String(r.name), ...having(roles), kind: as ?? (String(r.kind) as Kind) } : null;
  }

  /** Somebody who is in, or will be. They can be invited and register a device before their first day. all are the roles they have or will have. */
  private expected(id: string): { who: Actor; all: string[] } | null {
    if (this.row(id)) { const who = this.member(id); return who && { who, all: rolesOf(who) }; }
    const all = this.home.persons.held(id);
    return all.length ? { who: { id, name: id, role: "", kind: "person", of: this.home.persons.place(id)! }, all } : null;
  }

  /** The people with these ids or in these roles at this moment, each once. */
  among(ids: string[], roles: string[]): { id: string; phone: boolean }[] {
    const wanted = "IN (SELECT value FROM json_each(?2))";
    const { persons } = this.home;
    const records = [...new Set([...ids.filter((id) => persons.who(id)), ...persons.having(roles)])].map((id) => ({ id, phone: this.db.all("SELECT 1 FROM devices WHERE member = ? LIMIT 1", id).length > 0 }));
    return [...records, ...this.db.all(
      `SELECT id, EXISTS (SELECT 1 FROM devices WHERE member = m.id) AS phone FROM members m WHERE disabled = 0 AND kind = 'person' AND role != ''
        AND (id IN (SELECT value FROM json_each(?1)) OR role ${wanted} OR EXISTS (SELECT 1 FROM json_each(m.roles) j WHERE j.value ${wanted}))
       ORDER BY created_at LIMIT 200`, JSON.stringify(ids), JSON.stringify(roles)).map((r) => ({ id: String(r.id), phone: r.phone === 1 }))];
  }

  /** Every role that somebody has or will have. */
  rolesGiven(): Set<string> {
    return new Set([...Object.entries(this.home.blueprint.roles ?? {}).filter(([, r]) => r.signIn).map(([name]) => name), ...this.db.all("SELECT role FROM members UNION SELECT value FROM members, json_each(members.roles)").map((r) => String(r.role))]);
  }

  list(actor: Actor) {
    if (!this.home.runsWorkspace(actor)) fail("forbidden", "You may not see the members");
    const keys = this.db.all(`SELECT id, member, label, scope, created_at, expires_at, revoked_at, used_by, again_at, made_by FROM keys
      UNION ALL SELECT id, member, label, 'device', created_at, NULL, NULL, NULL, NULL, NULL FROM passkeys ORDER BY created_at`);
    const shown = (id: unknown) => ({ keys: keys.filter((k) => k.member === id).map((k) => ({
      id: k.id, label: k.label, scope: k.scope, createdAt: k.created_at,
      ...(k.expires_at ? { expiresAt: k.expires_at } : {}), ...(k.revoked_at ? { revokedAt: k.revoked_at } : {}), ...(k.used_by ? { usedBy: k.used_by } : {}), ...(k.again_at ? { triedAgainAt: k.again_at } : {}), ...(k.made_by ? { madeBy: k.made_by } : {}),
    })) });
    const records = this.home.persons.list().map((id) => ({ id, name: this.home.called({ id, name: id, role: "", kind: "person" }), record: this.home.persons.place(id), roles: ((who) => (who ? rolesOf(who) : []))(this.home.persons.who(id)), kind: "person", ...shown(id) }));
    return {
      ...(records.length ? { people: records } : {}),
      members: this.db.all("SELECT * FROM members ORDER BY created_at, id").map((m) => ({
        id: m.id, name: m.name, ...(rolesIn(m).length ? having(rolesIn(m)) : { role: null }), kind: m.kind, ...(m.disabled ? { disabled: true } : {}),
        ...shown(m.id),
      })),
    };
  }

  save(tx: Noted, input: Data): Data {
    const at = !this.row(String(input.id)) && this.home.persons.taken(String(input.id));
    if (at) return fail("refused", `"${String(input.id)}" is a record`, "Their roles follow from it: update that record. Another person needs another id.");
    const member = this.put(tx, input);
    tx.notes.push({ member });
    return { member };
  }

  /**
   * A role may only reach records through one that names the member, such as staff.account == actor.id. Until that one does, the
   * member sees nothing, and nobody would know why.
   */
  unnamed(id: string): { attention?: string[] } {
    const { collections } = this.home.blueprint;
    const all = this.expected(id)?.all;
    const wheres = this.home.roles(all ? { ...PUBLIC, ...having(all) } : PUBLIC).flatMap((role) => [
      ...Object.keys(role.can ?? {}).flatMap((c) => VERBS.map((v) => [c, grantOf(role, c, v)?.where] as const)),
      ...Object.keys(role.run ?? {}).map((a) => [this.home.blueprint.actions?.[a]?.on ?? "", runOf(role, a)?.where] as const),
    ]);
    const missing = new Set<string>();
    for (const [from, where] of wheres)
      for (const [, path] of (where ?? "").matchAll(/(?<![\w.])([A-Za-z_][\w.]*)\s*==\s*actor\.id\b/g)) {
        const steps = path!.split(".");
        const last = steps.pop()!;
        const place = steps.reduce<string | undefined>((c, step) => {
          const field = c === undefined ? undefined : collections[c]?.fields[step];
          return field?.type === "ref" ? field.to : undefined;
        }, from);
        const field = place === undefined ? undefined : collections[place]?.fields[last];
        // A task may have nobody yet. Someone's own record is what is looked for: it is reached through a reference, or there is one for each.
        if (field?.type !== "member" || !(steps.length || field.unique)) continue;
        if (!this.db.all(`SELECT 1 FROM ${table(place!)} r WHERE r.deleted_at IS NULL AND ${column(this.home.blueprint, place!, "r", last)} = ? LIMIT 1`, id).length) missing.add(`${place}.${last}`);
      }
    return missing.size ? { attention: [...missing].map((at) => `The role of "${id}" depends on ${at}, and no record there names "${id}" yet, so they will not see what is theirs. Create that record, or set ${at} to "${id}" on the one that is them.`) } : {};
  }

  private row = (id: string): Data | undefined => this.db.all("SELECT * FROM members WHERE id = ?", id)[0];

  /** One person, or several with one approval. Each gets a link of their own. */
  invite(tx: Noted, input: Data): Data {
    const people = input.people as Data[] | undefined;
    if (!people) return input.member === undefined ? fail("invalid", "invite needs member, or people") : this.inviteOne(tx, input);
    if (input.member !== undefined || input.name !== undefined || input.role !== undefined) return fail("invalid", "Send either member or people");
    if (!people.length || people.length > INVITE_MAX) return fail("invalid", `people takes 1 to ${INVITE_MAX}`);
    if (people.some((p) => typeof p?.member !== "string") || new Set(people.map((p) => p.member)).size < people.length) return fail("invalid", "Each of people needs a member of its own");
    return { people: people.map((p) => this.inviteOne(tx, p)) };
  }

  private inviteOne(tx: Noted, input: Data): Data {
    endless(input);
    const id = String(input.member);
    const record = this.row(id) ? null : this.home.persons.place(id);
    const there = this.row(id) !== undefined || record !== null;
    if (there && (input.name !== undefined || input.role !== undefined)) return fail("refused", `"${id}" is there already`, "For another person choose another id. To invite this one again, send only member. To change them, update their record, or use save_member for the owner.");
    if (!there && input.role === undefined) return fail("refused", `There is nobody "${id}"`, this.place());
    if (!there) this.put(tx, { id, name: input.name, role: input.role, kind: "person" });
    const { who: member, all = [] } = this.expected(id) ?? {};
    if (member?.kind !== "person") return fail("refused", "Only a person who has not been stopped, and who has a role, can be invited", "To let somebody back in, change their record, or use save_member for the owner. An AI or a program gets a key with issue_key.");
    const label = (role: string) => this.home.blueprint.roles?.[role]?.label ?? role;
    const name = record ? this.home.called(member) : member.name;
    // A code connects one AI and nothing else, so an AI may hold it. A link makes somebody's device, so it goes from person to person.
    const device = input.device === true || all.includes("owner") || !this.member(id) || this.hasDevice(id);
    // For themself: another AI of theirs, which gets no more than the one that asks.
    const own = id === tx.actor.id && !device;
    // A code that was made before and not used yet must not stay with whoever passes them on.
    if (own || record) this.db.all("UPDATE keys SET revoked_at = ? WHERE member = ? AND scope = 'connect' AND revoked_at IS NULL", this.at, id);
    if (record && !own) this.home.persons.admits(tx, id);
    const key = this.newKey(member.id, "invitation", device ? "join" : "connect", own ? NEXT_MS / DAY : this.invitedMs / DAY);
    if (!own && !this.home.runsWorkspace(tx.actor)) this.db.all("UPDATE keys SET made_by = ? WHERE id = ?", tx.actor.id, key.id);
    // Of a record the name is not written down, so that it goes with the record. previewOf() puts it in.
    tx.notes.push({ invited: key.id, ...(device ? { device } : {}), member: member.id, ...(record ? {} : { name }), role: [...new Set(all)].map(label).join(", "), ...(there ? {} : { added: true }) });
    return { ...key, member: member.id, name, invite: device ? "device" : "ai", ...(there ? {} : { added: true }),
      ...(own ? { message: "Show this code to your person: it connects one more AI of theirs, once, within an hour. They give it to that AI with the address in url, which says how. Never send it to anyone else." } : this.unnamed(id)) };
  }

  /** Where people belong who are neither owner nor banto. */
  private place(): string {
    const of = [...new Set(Object.values(this.home.blueprint.roles ?? {}).flatMap((r) => (r.signIn && r.of ? [r.of] : [])))];
    return of.length ? `People who work here are records of ${of.join(" or ")}: create one, and invite it with its id as member. Somebody new without a record can only be owner or banto.`
      : "People who work here are records. Give the blueprint a collection for them, such as staff, and a role with of and signIn for it. Then create their record and invite it with its id as member.";
  }

  private put(tx: Noted | null, input: Data) {
    const id = String(input.id);
    if (!MEMBER_ID.test(id) || ["public", "system"].includes(id)) fail("invalid", "A member id uses lowercase letters, digits, - and _, up to 40 characters");
    const old = this.db.all("SELECT * FROM members WHERE id = ?", id)[0];
    if (input.role !== undefined && input.roles !== undefined) fail("invalid", "Send either role or roles", "Either one replaces every role the member has.");
    endless(input);
    const was = old ? rolesIn(old) : [];
    const given = (input.roles as unknown[] | undefined) ?? (input.role === undefined && old ? was : [input.role ?? ""]);
    // Whoever has none from before (rolesIn) is still renamed and stopped.
    const none = given === was && !was.length;
    // Whoever runs the workspace does so first of all, whatever groups they are in.
    const roles = [...new Set(given.map(String))].sort((a, b) => Number(RUNS.includes(b)) - Number(RUNS.includes(a)));
    const role = roles[0] ?? "";
    const kind = String(input.kind ?? old?.kind ?? "person");
    const disabled = input.disabled ?? Boolean(old?.disabled);
    if (!["person", "agent"].includes(kind)) fail("invalid", "kind is person, or agent for an AI or a program");
    const unknown = roles.length || none ? roles.find((r) => !RUNS.includes(r) && !Object.hasOwn(this.home.blueprint.roles ?? {}, r)) : "";
    if (unknown !== undefined)
      fail("invalid", `There is no role "${unknown}"`, `Roles you can use: ${["owner", "banto", ...Object.keys(this.home.blueprint.roles ?? {})].join(", ")}`);
    if (kind === "person" && !RUNS.includes(role) && !(old?.kind === "person" && roles.every((r) => was.includes(r)))) fail("refused", "A person among the members is owner or banto", this.place());
    const taken = roles.find((r) => this.home.blueprint.roles?.[r]?.of);
    if (taken && !was.includes(taken)) fail("invalid", `The role "${taken}" is for the records of ${this.home.blueprint.roles![taken]!.of}, not for members`, "Give a program a role without of.");
    if (RUNS.includes(roles[1] ?? "")) fail("invalid", "Nobody is owner and banto at once");
    if (role === "owner" && kind === "agent") fail("invalid", "An AI cannot be owner", "The role of the AI that runs the workspace is banto.");
    const now = this.home.time();
    const member = { id, name: String(input.name ?? old?.name ?? id).slice(0, 100), ...(none ? { role: null } : having(roles)), kind, disabled: disabled === true };
    this.db.all(
      `INSERT INTO members(id,name,role,roles,kind,disabled,created_at) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, role=excluded.role, roles=excluded.roles, kind=excluded.kind, disabled=excluded.disabled`,
      id, member.name, role, roles.length > 1 ? JSON.stringify(roles) : null, kind, member.disabled ? 1 : 0, now.toISOString(),
    );
    if (!this.db.all("SELECT 1 FROM members WHERE role = 'owner' AND disabled = 0").length)
      fail("refused", "This would leave the workspace without an owner", "One owner has to stay who was not stopped.");
    return member;
  }

  issue(tx: Noted, input: Data): Data {
    const days = input.days === undefined ? null : Number(input.days);
    if (this.home.persons.place(String(input.member))) this.home.persons.admits(tx, String(input.member));
    const key = this.newKey(String(input.member), (input.label as string) ?? null, "all", days);
    tx.notes.push({ issuedKey: key.id, member: input.member });
    return { ...key, message: "This key is shown only now." };
  }

  newKey(member: string, label: string | null, scope: "all" | "mcp" | "cli" | "join" | "connect" | "dashboard" | `app:${string}`, days: number | null) {
    if (!this.expected(member)) return fail("not_found", `There is no member "${member}"`, "One who was stopped, or has no role any more, gets no key.");
    const id = newId("key", this.home.time().getTime());
    const secret = newSecret("obnt");
    const now = this.home.time();
    this.db.all(
      "INSERT INTO keys(id,member,hash,label,scope,created_at,expires_at) VALUES(?,?,?,?,?,?,?)",
      id, member, sha256(secret), label, scope, now.toISOString(),
      days === null ? null : new Date(now.getTime() + days * DAY).toISOString(),
    );
    return { id, key: secret };
  }

  /** An AI gives back the key it got through a sign-in. Whoever holds the key may end it; other keys are left alone. */
  endKey(secret: string) {
    const row = this.db.all("UPDATE keys SET revoked_at = ? WHERE hash = ? AND (scope IN ('mcp', 'cli', 'dashboard') OR scope LIKE 'app:%') AND revoked_at IS NULL RETURNING id", this.home.time().toISOString(), sha256(secret))[0];
    if (row) this.db.all("DELETE FROM sessions WHERE connection = ?", String(row.id));
  }

  /** Keys and registered devices are both stopped here. */
  revoke(tx: Noted, input: Data): Data {
    const id = String(input.id);
    const row = this.db.all("UPDATE keys SET revoked_at = coalesce(revoked_at, ?) WHERE id = ? RETURNING member, scope, created_at", this.home.time().toISOString(), id)[0];
    const device = row ? undefined : this.db.all("DELETE FROM passkeys WHERE id = ? RETURNING member, created_at", id)[0];
    if (device) {
      this.db.all("DELETE FROM devices WHERE passkey = ?", id);
      // Nobody kept which device a dashboard was opened with either.
      this.db.all("UPDATE keys SET revoked_at = ? WHERE member = ? AND scope = 'dashboard' AND revoked_at IS NULL", this.home.time().toISOString(), device.member!);
    }
    const member = (row ?? device)?.member;
    if (member === undefined) return fail("not_found", `There is no key "${id}"`);
    // Nobody kept which device opened a conversation, so all of this person start again with a device.
    this.db.all("DELETE FROM sessions WHERE connection = ?1 OR member = ?2", id, device ? member : null);
    tx.notes.push({ revokedKey: id, member });
    const since = device?.created_at ?? row?.created_at;
    const left = device || ["mcp", "cli"].includes(String(row?.scope)) ? this.db.all("SELECT id, label FROM keys WHERE member = ? AND scope IN ('mcp', 'cli') AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) AND created_at >= ? ORDER BY created_at DESC LIMIT 50", member, tx.now.toISOString(), since!) : [];
    return { revoked: id, ...(left.length ? { connections: left, message: device ? "The AI connections in connections were made since this device was registered, and keep working. If the device was lost or taken, stop the ones that were on it with revoke_key." : "The AI connections in connections were made for the same person since this one, perhaps with a code it made, and keep working. If this one was not in the hands of its person, stop those too with revoke_key." } : {}) };
  }

  /** Registered devices (passkeys). site is where it was registered; it does not work once the workspace has moved. */
  addPasskey(member: Actor, passkey: { id: string; publicKey: string; site: string; label: string }, invite: string) {
    if (member.kind !== "person") return fail("forbidden", "Only a person can register a device");
    return this.db.tx(() => {
      if (this.db.all("SELECT 1 FROM passkeys WHERE id = ?", passkey.id).length) failTo("joinedAlready", "refused", "This device is already registered");
      this.db.all("INSERT INTO passkeys(id,member,public_key,site,label,created_at) VALUES(?,?,?,?,?,?)",
        passkey.id, member.id, passkey.publicKey, passkey.site, passkey.label.slice(0, 80), this.home.time().toISOString());
      // An invitation works once.
      this.db.all("UPDATE keys SET revoked_at = ? WHERE hash = ? AND scope = 'join'", this.home.time().toISOString(), sha256(invite));
      // The first device ends every other link that was made to register it. They are still in conversations.
      if (this.db.all("SELECT 1 FROM passkeys WHERE member = ? LIMIT 2", member.id).length === 1) this.db.all("UPDATE keys SET revoked_at = ? WHERE member = ? AND scope IN ('join', 'connect') AND revoked_at IS NULL", this.home.time().toISOString(), member.id);
      return { registered: member.name };
    });
  }

  passkey(id: string, site: string): { publicKey: string; actor: Actor } | null {
    const row = this.db.all("SELECT member, public_key FROM passkeys WHERE id = ? AND site = ?", id, site)[0];
    const actor = row ? this.member(String(row.member)) : null;
    return row && actor ? { publicKey: String(row.public_key), actor } : null;
  }

  /** Whether a device is somebody's who may not come in now. */
  shutOut(id: string, site: string): boolean {
    return !this.passkey(id, site) && this.db.all("SELECT 1 FROM passkeys WHERE id = ? AND site = ?", id, site).length > 0;
  }

  /** Whether somebody registered any device, wherever. Until then they decide nothing. */
  hasDevice(member: string): boolean {
    return this.db.all("SELECT 1 FROM passkeys WHERE member = ? LIMIT 1", member).length > 0;
  }

  /** Uses up the code of an invitation. It connects one AI, once. Says for whom. */
  spend(hash: string): Actor | null {
    const now = this.home.time().toISOString();
    const row = this.db.all("UPDATE keys SET revoked_at = ?1 WHERE hash = ?2 AND scope = 'connect' AND revoked_at IS NULL AND expires_at > ?1 RETURNING member", now, hash)[0];
    return row ? this.member(String(row.member)) : null;
  }

  /** Gives an AI the key of its own, for the person who said yes or for the code of an invitation. null when the code was used, has ended, or is none. */
  connect(who: { member: string } | { code: string }, label: string, scope: "mcp" | "cli"): { id: string; key: string; member: string } | null {
    return this.db.tx(() => {
      const member = "code" in who ? this.spend(who.code)?.id : who.member;
      if (!member) return null;
      const key = this.newKey(member, label, scope, Number.isFinite(this.connectedMs) ? this.connectedMs / DAY : null);
      if ("code" in who) this.db.all("UPDATE keys SET used_by = ? WHERE hash = ?", key.id, who.code);
      return { ...key, member };
    });
  }

  /**
   * Whether this is the code of an invitation that somebody used already. They may have used it themselves, or somebody else was first, and nobody but
   * them can tell. The first time it is written in the journal, so that the owner can find it.
   */
  usedBefore(hash: string): boolean {
    const row = this.db.all("SELECT id, member, used_by, again_at FROM keys WHERE hash = ? AND scope = 'connect' AND used_by IS NOT NULL", hash)[0];
    if (row && !row.again_at)
      this.db.tx(() => {
        this.db.all("UPDATE keys SET again_at = ? WHERE id = ?", this.at, row.id!);
        const tx = this.home.begin(SYSTEM_ACTOR, "code_again");
        tx.notes.push({ codeAgain: row.used_by, member: row.member });
        this.home.commit(tx);
      });
    return !!row;
  }

  /** Whether somebody may let in one more AI of their own unasked. With a device they need no code, and what an owner can do is never passed on by an AI. */
  mayAddOwn(actor: Actor): boolean {
    const own = this.member(actor.id);
    return own?.kind === "person" && !rolesOf(own).includes("owner") && !this.hasDevice(own.id);
  }

  passkeysOf(member: string, site: string): number {
    return Number(this.db.all("SELECT count(*) n FROM passkeys WHERE member = ? AND site = ?", member, site)[0]!.n);
  }

  /** The first owner, whom the AI of the workspace itself works for. */
  owner(): Actor {
    return this.member(String(this.db.all("SELECT id FROM members WHERE role = 'owner' AND disabled = 0 ORDER BY created_at LIMIT 1")[0]?.id)) ?? fail("refused", "This workspace is not open yet");
  }

  /** Whoever runs the server can let the owner back in, by setting a secret there. Each secret works once. */
  recovering(secret: string): Actor {
    if (recall(this.db, "recovered") === sha256(secret)) failTo("recovered", "unauthorized", "This recovery secret was already used");
    return this.owner();
  }
  recovered(secret: string) {
    remember(this.db, "recovered", sha256(secret));
  }

  hasPasskeys(site: string) {
    return this.db.all("SELECT 1 FROM passkeys WHERE site = ? LIMIT 1", site).length > 0;
  }

  /** The key decides who it is. What a request says about itself does not count. */
  authenticate(secret: string): { actor: Actor; scope: string } {
    const row = this.db.all("SELECT id, member, scope, label, expires_at FROM keys WHERE hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)", sha256(secret), this.home.time().toISOString())[0];
    // An invitation opens nothing but the registration of a device, and that before the first day too.
    const actor = row ? (row.scope === "join" ? this.expected(String(row.member))?.who : this.member(String(row.member))) : null;
    const app = String(row?.scope).startsWith("app:") ? String(row!.scope).slice(4) : null;
    // An app that was taken out of the blueprint, or from this role, is out at once.
    if (!row || !actor || (app !== null && !this.mayEnter(actor, app))) return failTo("badKey", "unauthorized", "This key does not work", "Check that it is right and has not expired.");
    // A connection goes on while it is used. Once a day is enough to know that, and more often where the time is short.
    if (["mcp", "cli"].includes(String(row.scope))) {
      const now = this.home.time().getTime();
      const ms = this.connectedMs;
      const end = row.expires_at ? Date.parse(String(row.expires_at)) : Infinity;
      if (end > now + ms || end < now + ms - unnoted(ms)) this.db.all("UPDATE keys SET expires_at = ? WHERE id = ?", Number.isFinite(ms) ? new Date(now + ms).toISOString() : null, row.id!);
    }
    if (app !== null) return { actor: { ...actor, connection: String(row.id), app: appName(this.home.blueprint.apps![app]!.label ?? app) }, scope: String(row.scope) };
    return { actor: { ...actor, connection: String(row.id), ...(row.label ? { app: appName(String(row.label).replace(/ ?[(（]MCP[)）]$/, "")) } : {}) }, scope: String(row.scope) };
  }

  /** The time without use was changed: it counts for the connections there are, from when each was last used. */
  spanConnections(before: string | undefined) {
    const [old, ms] = [connectedMs(before), this.connectedMs];
    if (old === ms) return;
    const now = this.home.time().getTime();
    const live = "scope IN ('mcp', 'cli') AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)";
    if (!Number.isFinite(ms)) this.db.all(`UPDATE keys SET expires_at = NULL WHERE ${live}`, this.at);
    // Nobody wrote down when those without an end were used, so they begin now.
    else if (!Number.isFinite(old)) this.db.all(`UPDATE keys SET expires_at = ? WHERE ${live}`, new Date(now + ms).toISOString(), this.at);
    // The last use may be a little later than what was noted. Nobody loses a connection for that.
    else this.db.all(`UPDATE keys SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', expires_at, ?) WHERE ${live}`, `${(ms - old + (ms < old ? unnoted(old) : 0)) / 1000} seconds`, this.at);
  }

  get connectedMs(): number {
    return connectedMs(this.home.blueprint.connections);
  }

  get invitedMs(): number {
    return invitedMs(this.home.blueprint.invitations);
  }

  /** Whether this person may sign in to an app made elsewhere. */
  mayEnter(actor: Actor, app: string): boolean {
    const own = Object.hasOwn(this.home.blueprint.apps ?? {}, app) ? this.home.blueprint.apps![app]! : null;
    return !!own && actor.kind === "person" && (actor.role === "owner" || !own.roles || rolesOf(actor).some((role) => own.roles!.includes(role)));
  }
  /** The key an app gets for somebody who signed in to it. Those that ended are of no more use to anyone. */
  appKey(member: string, app: string) {
    const ms = duration(this.home.blueprint.apps![app]!.stay ?? APP_STAY)!;
    this.db.all("DELETE FROM keys WHERE member = ? AND scope LIKE 'app:%' AND expires_at < ?", member, this.home.time().toISOString());
    return { ...this.newKey(member, app, `app:${app}`, ms / DAY), seconds: Math.floor(ms / 1000) };
  }
  /** The key that signs who somebody is. Given one, keeps it unless there is one already. */
  signKey(made?: string): string | null {
    if (made) this.db.all("INSERT OR IGNORE INTO meta(key,value) VALUES('sign_key',?)", made);
    return recall(this.db, "sign_key");
  }

  /** Makes the keys of the owner and banto, once. */
  open(owner = UNNAMED): { owner: string; banto: string; invite: string } {
    return this.db.tx(() => {
      if (this.db.all("SELECT 1 FROM members LIMIT 1").length) fail("refused", "This workspace is already open");
      this.put(null, { id: "owner", name: owner, role: "owner", kind: "person" });
      this.put(null, { id: "banto", name: "Banto", role: "banto", kind: "agent" });
      return { owner: this.newKey("owner", "first key", "all", null).key, banto: this.newKey("banto", "first key", "all", null).key, invite: this.newKey("owner", "first invitation", "join", this.invitedMs / DAY).key };
    });
  }

  get isOpen() {
    return this.db.all("SELECT 1 FROM members LIMIT 1").length > 0;
  }

  /** Whether a device check opened this connection. It belongs to the connection, not the person. The length is counted when read, so making it shorter works at once. */
  sessionOf(connection: string | undefined): { member: string; until: string } | null {
    const row = connection ? this.db.all("SELECT member, proven_at, answered_at FROM sessions WHERE connection = ?", connection)[0] : undefined;
    if (!row) return null;
    const until = Math.min(Date.parse(String(row.answered_at)) + this.sessionMs, Date.parse(String(row.proven_at)) + duration(this.home.blueprint.sessionMax ?? SESSION_MAX)!);
    return until > this.home.time().getTime() ? { member: String(row.member), until: new Date(until).toISOString() } : null;
  }

  get sessionMs(): number {
    return Math.min(duration(this.home.blueprint.session ?? SESSION)!, duration(this.home.blueprint.sessionMax ?? SESSION_MAX)!);
  }

  get sessionText(): string {
    const { session = SESSION, sessionMax = SESSION_MAX } = this.home.blueprint;
    return duration(session)! <= duration(sessionMax)! ? session : sessionMax;
  }

  /** The language a member last used on our pages. A confirmation inside a conversation has no browser to ask. */
  speaks(member: string, accept?: string | null): string {
    if (!this.row(member)) return this.home.persons.speaks(member, accept);
    if (accept) this.db.all("UPDATE members SET lang = ?1 WHERE id = ?2 AND lang IS NOT ?1", accept.slice(0, 200), member);
    return String(this.db.all("SELECT lang FROM members WHERE id = ?", member)[0]?.lang ?? "");
  }

  /** Lets a connection answer in the conversation for a while, only if the device and the connection belong to the same person. */
  startSession(person: Actor, connection: string, member: string) {
    if (person.kind !== "person" || person.id !== member || !this.sessionMs || this.keptInFile(connection)) return;
    const now = this.home.time();
    const at = now.toISOString();
    this.db.tx(() => {
      this.db.all("INSERT INTO sessions(connection,member,proven_at,answered_at) VALUES(?1,?2,?3,?3) ON CONFLICT(connection) DO UPDATE SET member = ?2, proven_at = ?3, answered_at = ?3", connection, member, at);
      this.db.all("INSERT INTO journal(tx,at,actor,op,after,proof) VALUES(?,?,?,'start_session',?,'faceId')", newId("tx", now.getTime()), at, member, JSON.stringify({ connection }));
    });
  }

  /** The command line keeps its key in a file the AI can read, so an answer over that connection proves nothing. */
  keptInFile(connection: string): boolean {
    return this.db.all("SELECT 1 FROM keys WHERE id = ? AND scope = 'cli'", connection).length > 0;
  }

  /** The person answered in the conversation. Only this extends the time, never what the AI does. */
  answered(connection: string) {
    this.db.all("UPDATE sessions SET answered_at = ? WHERE connection = ?", this.home.time().toISOString(), connection);
  }

  /** The id of the person someone works for: their own, and for the AI of the workspace itself the owner. What belongs to a person is looked up by this. */
  personOf(actor: Actor): string {
    return actor.role === "banto" && this.member(actor.id)?.kind === "agent" ? this.owner().id : actor.id;
  }

  /** Closes every open connection of the person, the dashboard too. It only makes things stricter, so an AI may do it. */
  endSession(actor: Actor): Data {
    return this.db.tx(() => {
      const ended = this.db.all("DELETE FROM sessions WHERE member IN (?, ?) RETURNING connection", actor.id, this.personOf(actor)).length;
      const now = this.home.time();
      if (ended) this.db.all("INSERT INTO journal(tx,at,actor,op,after,agent) VALUES(?,?,?,'end_session',?,?)", newId("tx", now.getTime()), now.toISOString(), actor.id, JSON.stringify({ ended }), actor.kind === "agent" ? 1 : null);
      return { ended, message: "The next confirmation starts with the person's device." };
    });
  }
}
