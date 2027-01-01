import { alike } from "./json.ts";
import { BUILTIN_ROLES, fileSize, parseLimit } from "./rights.ts";
import { type Check, NAME } from "./shape.ts";
import { type Collection, type Grant, isSystemField, type Role } from "./types.ts";

/** How many people of one role somebody may have in. */
const HOSTED_MAX = 1000;

/** Whether the roles of a blueprint are written as they may be. */
export function roles(check: Check) {
  const { bp, had, bad, shape, entries } = check;
  for (const [name, value] of entries("roles", bp.roles, NAME)) {
    const at = `roles.${name}`;
    if (BUILTIN_ROLES.includes(name)) bad(at, "owner, banto and system are built in and cannot be changed");
    if (!shape(at, value, {
      label: "string", description: "string", can: "object", run: "object", approve: "any",
      journal: "boolean", undo: "boolean", upload: "any", limit: "string", invite: "object", of: "string", signIn: "boolean", where: "string", for: "string", shortcuts: "any",
    })) continue;
    const role = value as unknown as Role;
    for (const [c, grants] of Object.entries(role.can ?? {})) {
      const collection = bp.collections[c];
      if (c !== "*" && !collection) bad(`${at}.can.${c}`, "there is no such collection");
      if (typeof grants === "boolean" || grants === "read" || grants === "*") continue;
      if (!shape(`${at}.can.${c}`, grants, { read: "any", create: "any", update: "any", delete: "any", free: "boolean", invite: "any" })) continue;
      if (grants.free && c !== "*" && !collection?.noOverlap?.length) bad(`${at}.can.${c}.free`, "works on a collection with noOverlap");
      for (const [verb, p] of Object.entries(grants)) {
        if (verb === "free") continue;
        if (verb === "invite") {
          if (typeof p !== "boolean" && !(p && typeof p === "object" && typeof p.where === "string" && Object.keys(p).length === 1)) bad(`${at}.can.${c}.invite`, 'is true, or {"where": "…"}');
          else if (!Object.values(bp.roles ?? {}).some((r) => r?.of === c && r.signIn)) bad(`${at}.can.${c}.invite`, `needs a role with "of": "${c}" and "signIn": true`);
          continue;
        }
        permission(check, `${at}.can.${c}.${verb}`, p, collection ?? null);
        if (c === "*" && typeof p === "object") bad(`${at}.can.*.${verb}`, "* only takes true, false or \"ask\"");
      }
      if (typeof grants.read === "object" && grants.read.ask) bad(`${at}.can.${c}.read`, "reading cannot ask a person");
      if (grants.read === "ask") bad(`${at}.can.${c}.read`, "reading cannot ask a person");
    }
    for (const [a, p] of Object.entries(role.run ?? {})) {
      if (a !== "*" && !bp.actions?.[a]) bad(`${at}.run.${a}`, "there is no such action");
      permission(check, `${at}.run.${a}`, p, null);
      if (typeof p === "object" && p.fields) bad(`${at}.run.${a}.fields`, "fields does not work on actions");
    }
    if (role.approve !== undefined && typeof role.approve !== "boolean" && !Array.isArray(role.approve))
      bad(`${at}.approve`, "must be true or an array of collection and action names");
    // Until 0.35.0 there were shortcuts. Like the settings of plugins, what a role says about them may stay as it was.
    if (role.shortcuts !== undefined && !alike(role.shortcuts, had?.roles?.[name]?.shortcuts ?? null)) bad(`${at}.shortcuts`, "there are no shortcuts any more. What people use without an AI is an app made outside: see the guide rest");
    if (role.upload !== undefined && typeof role.upload !== "boolean" && fileSize(role.upload) === null) bad(`${at}.upload`, "is true, or the largest file, such as 50mb or 2gb");
    for (const key of ["of", "for"] as const)
      if (role[key] !== undefined && !Object.hasOwn(bp.collections, role[key])) bad(`${at}.${key}`, "is the name of a collection, such as customers");
    for (const [whom, most] of Object.entries(role.invite ?? {})) {
      const to = Object.hasOwn(bp.roles ?? {}, whom) && whom !== "public" ? bp.roles![whom] : undefined;
      if (!to) bad(`${at}.invite.${whom}`, "is no role of this blueprint that a member can have");
      else if (to.of) bad(`${at}.invite.${whom}`, `is for the records of ${to.of}, not for members`);
      else if (to.invite) bad(`${at}.invite.${whom}`, "may invite itself. Whoever was invited this way invites nobody, so give a role without invite");
      if (!Number.isInteger(most) || most < 1 || most > HOSTED_MAX) bad(`${at}.invite.${whom}`, `is how many people each of them may have in, from 1 to ${HOSTED_MAX}, such as {"${whom}": 10}`);
    }
    if (role.invite && (role.of || name === "public")) bad(`${at}.invite`, "is for members");
    if (name === "public" && (role.of || role.for)) bad(at, "is for visitors nobody knows, so of and for do not work here");
    if (role.of && role.for) bad(`${at}.for`, "does not go with of: whoever is a record here speaks only for themself");
    if (role.signIn && !role.of) bad(`${at}.signIn`, "goes with of: it lets the records of a collection sign in");
    if (role.where !== undefined && !role.of) bad(`${at}.where`, "works with of: it says which records of that collection have this role");
    for (const key of ["approve", "undo"] as const) if (role.of && !role.signIn && role[key]) bad(`${at}.${key}`, "is for members, not for the records of a collection");
    if (role.for && !Object.values(bp.roles ?? {}).some((r) => r?.of === role.for)) bad(`${at}.for`, `needs a role with "of": "${role.for}", which says what those it speaks for may do`);
    if (role.limit !== undefined && !parseLimit(role.limit)) bad(`${at}.limit`, "is written like 10/minute (second minute hour day)");
  }
}

function permission({ bad, shape }: Check, at: string, value: unknown, collection: Collection | null) {
  if (typeof value === "boolean" || value === "ask" || (value === "*" && /\.(read|create|update)$/.test(at) && collection)) return;
  if (!shape(at, value, { where: "string", fields: "any", ask: "any" })) return;
  const g = value as Grant;
  if (g.ask !== undefined && g.ask !== true && typeof g.ask !== "string") bad(`${at}.ask`, "must be true or an expression");
  if (g.fields === undefined || (g.fields as unknown) === "*") return;
  if (!Array.isArray(g.fields)) return bad(`${at}.fields`, 'must be an array of field names, or "*" for all, also those that come later');
  for (const f of g.fields)
    if (collection && !collection.fields[f] && !isSystemField(f)) bad(`${at}.fields`, `there is no field ${f}`);
}
