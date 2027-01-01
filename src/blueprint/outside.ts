import { redirectable } from "../common/address.ts";
import { SIGNATURES } from "../common/inbox.ts";
import { type Check, NAME, targeted } from "./shape.ts";
import { DAY, duration, MINUTE } from "../common/time.ts";
import type { App, Data, Inbox, Signature } from "../common/types.ts";

/** Whether what is sent to other services is written as it may be. */
export function hooks({ bp, bad, shape, entries }: Check) {
  for (const [name, value] of entries("hooks", bp.hooks, NAME)) {
    const at = `hooks.${name}`;
    if (!shape(at, value, { on: "any", when: "string", url: "string", headers: "object", body: "any" }, ["on", "url"])) continue;
    const url = (value as Data).url as string;
    if (!/^https?:\/\//.test(url) && !/^\$[A-Z][A-Z0-9_]*$/.test(url))
      bad(`${at}.url`, "must be an http(s) URL or $NAME for an environment variable");
    if (url.startsWith("$OBANTO_")) bad(`${at}.url`, "cannot be a setting of Obanto itself. Use another name, such as $HOOK_URL");
    for (const [key, sent] of Object.entries(((value as Data).headers ?? {}) as Data)) {
      const place = `${at}.headers.${key}`;
      if (!/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(key)) bad(place, "is no name of a header");
      else if (/^(content-|obanto-|transfer-|proxy-|sec-)|^(host|connection|cookie|expect|te|trailer|upgrade|via|forwarded)$/i.test(key)) bad(place, "is set by Obanto itself");
      else if (typeof sent !== "string" || !/^[\x20-\x7e]{1,1000}$/.test(sent)) bad(place, "is one line of plain text, such as Bearer $MAIL_KEY");
      else if (namesIn(sent).some((name) => name.startsWith("OBANTO_"))) bad(place, "cannot name a setting of Obanto itself. Use another name, such as $MAIL_KEY");
      else if (/auth|key|token|secret|password/i.test(key) && !namesIn(sent).length) bad(place, "looks like a secret, which does not belong in the blueprint. Put it into an environment variable of the server and write $NAME here, such as Bearer $MAIL_KEY");
    }
    for (const event of [(value as Data).on].flat()) {
      const [head, verb, more] = String(event).split(".");
      const known =
        (head === "run" && bp.actions?.[verb!]) || event === "ask.create" ||
        (bp.collections[head!] && ["create", "update", "delete"].includes(verb!));
      if (!known || more) bad(`${at}.on`, `there is no event "${event}" (such as bookings.create, run.cancel_booking, ask.create)`);
    }
  }
}

/** The environment variables a text names, such as MAIL_KEY in "Bearer $MAIL_KEY". */
export const namesIn = (text: string) => [...text.matchAll(NAMED)].map((m) => m[1]!);
/** The text with their values, or the name of one that is not set. */
export function filledIn(text: string, secrets: Record<string, string | undefined>): { text: string } | { missing: string } {
  const missing = namesIn(text).find((name) => !secrets[name]);
  return missing ? { missing } : { text: text.replace(NAMED, (_, name: string) => secrets[name]!) };
}
const NAMED = /\$([A-Z][A-Z0-9_]*)/g;

/** Whether what other services send is written as it may be. */
export function inbox(check: Check) {
  const { bp, bad, shape, entries } = check;
  for (const [name, value] of entries("inbox", bp.inbox, NAME)) {
    const at = `inbox.${name}`;
    if (!shape(at, value, { verify: "any", secret: "string", if: "string", each: "string", once: "string", run: "string", id: "string", input: "object" }, ["verify", "secret", "run"])) continue;
    const { verify, secret, run, id, each } = value as unknown as Inbox;
    if (!/^\$[A-Z][A-Z0-9_]*$/.test(secret) || secret.startsWith("$OBANTO_")) bad(`${at}.secret`, "is $NAME for an environment variable, never the secret itself, and not a setting of Obanto");
    if (typeof verify === "string") {
      if (!Object.hasOwn(SIGNATURES, verify)) bad(`${at}.verify`, `must be one of ${Object.keys(SIGNATURES).join(", ")}, or a description such as { "header": "X-Signature", "encoding": "hex" }`);
    } else if (shape(`${at}.verify`, verify, { header: "string", algorithm: "string", encoding: "string", prefix: "string", signed: "string", timestamp: "string", id: "string", token: "boolean" }, ["header"])) {
      const v = verify as unknown as Signature;
      if (v.algorithm && !["sha256", "sha1", "sha512"].includes(v.algorithm)) bad(`${at}.verify.algorithm`, "must be sha256, sha1 or sha512");
      if (v.encoding && !["hex", "base64"].includes(v.encoding)) bad(`${at}.verify.encoding`, "must be hex or base64");
      for (const key of ["header", "timestamp", "id"] as const) if (v[key] !== undefined && !/^[A-Za-z0-9-]+$/.test(v[key])) bad(`${at}.verify.${key}`, "must be the name of a header");
      if (v.token) for (const key of ["prefix", "algorithm", "encoding", "signed", "timestamp"] as const) if (v[key] !== undefined) bad(`${at}.verify.${key}`, "does nothing with token: the header holds the secret itself");
      if (v.signed !== undefined && !v.signed.includes("{body}")) bad(`${at}.verify.signed`, "must contain {body}, or anyone could change what was sent");
      if (v.signed?.includes("{timestamp}") && !v.timestamp) bad(`${at}.verify.timestamp`, "is required for {timestamp} in signed");
      if (v.timestamp && !v.signed?.includes("{timestamp}")) bad(`${at}.verify.signed`, "must contain {timestamp}, or anyone could change the time");
      if (v.signed?.includes("{id}") && !v.id) bad(`${at}.verify.id`, "is required for {id} in signed");
    }
    if (each !== undefined && !/^[A-Za-z_]\w*(\.\w+)*$/.test(each)) bad(`${at}.each`, "is the name of a list in what is sent, such as events");
    targeted(check, at, run, id);
  }
}

/** Whether the apps people sign in to with Obanto are written as they may be. */
export function apps({ bp, bad, shape, entries }: Check) {
  for (const [name, value] of entries("apps", bp.apps, NAME)) {
    const at = `apps.${name}`;
    if (!shape(at, value, { label: "string", description: "string", returns: "array", roles: "array", work: "boolean", stay: "string" }, ["returns"])) continue;
    const { returns, roles, stay } = value as unknown as App;
    if (!returns.length || returns.length > 10 || !returns.every(redirectable)) bad(`${at}.returns`, 'is a list of up to 10 full addresses the app takes people back at, such as ["https://app.example.com/callback"]. https, http://localhost, or the scheme of an app on a phone');
    for (const r of roles ?? []) if (r === "public" || !Object.hasOwn(bp.roles ?? {}, r) || (bp.roles![r]!.of && !bp.roles![r]!.signIn)) bad(`${at}.roles`, `there is no role "${String(r)}" with people who sign in${r === "owner" ? ". The owner may always sign in" : ""}`);
    if (stay !== undefined && !(duration(stay) !== null && duration(stay)! >= MINUTE && duration(stay)! <= 90 * DAY)) bad(`${at}.stay`, 'is how long a sign-in lasts, such as "8h" or "30d". 90d at most');
  }
}
