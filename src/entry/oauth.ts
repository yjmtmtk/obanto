import { createHash } from "node:crypto";
import { readBody } from "./http.ts";
import { newCode, newSecret, sha256 } from "../common/ids.ts";
import { lasting, type Voice, voice } from "../common/messages.ts";
import type { Pages } from "../pages.ts";
import { challenge as prove, page, proven } from "./person.ts";
import { escape } from "./reply.ts";
import { DAY, HOUR } from "../common/time.ts";
import { givenTo, keysOf, signedAs } from "./identity.ts";
import { loopback, redirectable } from "../common/address.ts";
import type { Actor, Data } from "../common/types.ts";
import type { Workspace } from "../core/workspace.ts";

/**
 * The entrance for AIs whose settings take no key, such as claude.ai and ChatGPT.
 * The person proves who they are, with Face ID or, before any device is registered, their key. The AI gets a key of its own that expires and only works for MCP.
 *
 * The command line comes in here too, by the device flow (RFC 8628): it shows a link, and the person may open it on any device, such as the phone
 * that is registered. Its key also works for the API, but everywhere as an AI, and it never answers confirmations.
 */
const CODE_MS = 5 * 60_000;
const CLIENT_MS = 365 * DAY;
/** An app that nobody has connected with yet. */
const CLIENT_NEW_MS = HOUR;
const CLIENTS = 5000;
const DEVICES = 1000;
const BODY_MAX = 64 * 1024;
const DEVICE_MS = 10 * 60_000;
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** An AI that runs commands turns the code of an invitation into its key without a page. */
const CODE_GRANT = "urn:obanto:invitation";
const USED = "the invitation was already used. If your person used it themself, that AI is connected and can make a code for the next one (invite). If not, somebody else did: they should tell whoever invited them right away, who can stop that connection";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
  });
const problem = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);

/** Desktop apps listen on a different port every time (RFC 8252). */
function matches(registered: string, asked: string) {
  if (registered === asked) return true;
  const a = new URL(registered);
  const b = new URL(asked);
  return loopback(a) && loopback(b) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

const put = (workspace: Workspace, kind: string, secret: string, body: Data, ms: number) =>
  workspace.db.all("INSERT INTO oauth(id,kind,body,expires_at) VALUES(?,?,?,?)", sha256(secret), kind, JSON.stringify(body), new Date(Date.now() + ms).toISOString());
function read(workspace: Workspace, kind: string, secret: string): Data | null {
  const row = workspace.db.all("SELECT body FROM oauth WHERE id = ? AND kind = ? AND expires_at > ?", sha256(secret), kind, new Date().toISOString())[0];
  return row ? (JSON.parse(String(row.body)) as Data) : null;
}

/** When there are too many, the one that ends first goes. Apps somebody connected with end last. */
function makeRoom(workspace: Workspace, kind: "client" | "device", max: number) {
  if (Number(workspace.db.all("SELECT count(*) n FROM oauth WHERE kind = ?", kind)[0]!.n) < max) return;
  workspace.db.all("DELETE FROM oauth WHERE id = (SELECT id FROM oauth WHERE kind = ? ORDER BY expires_at LIMIT 1)", kind);
}

const said = (speak: Voice) => (...args: Parameters<Voice["t"]>) => escape(speak.t(...args));

/** The button to decline comes after the hidden answer of the form. */
const refuses = (form: URLSearchParams) => form.getAll("decision").at(-1) === "no";

/** People paste the whole invitation as readily as the code in it. */
const pasted = (form: URLSearchParams) => /obnt_[\w-]{43}/.exec(form.get("key") ?? "")?.[0] ?? (form.get("key") ?? "").trim();

/** What the page says when that did not let them in. */
const refusal = (workspace: Workspace, form: URLSearchParams) => (!form.get("passkey") && workspace.people.usedBefore(sha256(pasted(form))) ? "connectUsed" : "connectFailed");

/**
 * The key of an AI that was let in. It does not say when it ends: it goes on while it is used, and an app that was told a day would ask its person to
 * connect again on that day.
 */
function keyed(workspace: Workspace, given: { member: string } | { code: string }, name: string, scope: "mcp" | "cli", then?: (id: string) => void): Response {
  const made = workspace.people.connect(given, name, scope);
  if (!made) return problem("invalid_grant", "code" in given && workspace.people.usedBefore(given.code) ? USED : "this code was used, has ended, or is none");
  then?.(made.id);
  return json({ access_token: made.key, token_type: "Bearer" });
}

/** Who answered the page: a registered device, a person's own key, or the code of an invitation. The code counts as used only when the AI gets its key. */
function whose(workspace: Workspace, url: URL, form: URLSearchParams, purpose: string, accept: string | null, codes = true): { actor: Actor; passkey: boolean; code?: string } {
  const passkey = form.get("passkey");
  const secret = pasted(form);
  const { actor, scope } = passkey ? { actor: proven(workspace, url, purpose, JSON.parse(passkey)), scope: "all" } : workspace.people.authenticate(secret);
  if (scope !== "all" && !(codes && scope === "connect")) throw new Error("scope");
  workspace.people.speaks(actor.id, accept);
  return { actor, passkey: !!passkey, ...(scope === "connect" ? { code: sha256(secret) } : {}) };
}

/** The page that asks a person whether an AI may connect. */
function permission(workspace: Workspace, o: { app: string; about: string; action: string; keep: string; purpose: string; device: boolean; chats: boolean; notice: string; target?: URL; speak: Voice; pages: Pages }) {
  const t = said(o.speak);
  return page(
    o.speak.t("connectTitle"),
    `<p class="workspace">${escape(workspace.blueprint.name)}</p><h1>${t("connectTitle")}</h1><p>${t("connectAsk", { app: o.app, workspace: workspace.blueprint.name })}</p>${o.about}
     <ul><li>${t("connectRole")}</li><li>${t("connectNoApprove")}</li>${o.device && o.chats && workspace.people.sessionMs ? `<li>${t("connectSession", { time: lasting(workspace.people.sessionText, o.speak) })}</li>` : ""}<li>${Number.isFinite(workspace.people.connectedMs) ? t("connectDays", { days: lasting(workspace.people.connectedMs, o.speak) }) : t("connectAlways")}</li></ul>
     <form class="foot" method="post" action="${o.action}">${o.keep}<input type="hidden" name="passkey"><input type="hidden" name="decision" value="yes"><p class="bad" role="alert">${o.notice}</p>
     ${o.device ? `<div class="row"><button name="decision" value="no">${t("decline")}</button>${proving(workspace, o.purpose, t("connectProve"))}</div><div class="or">` : ""}
     <label>${t("connectKeyLabel")}<input name="key" type="password" autocomplete="off" placeholder="obnt_…"></label>
     <div class="row">${o.device ? "" : `<button name="decision" value="no">${t("decline")}</button>`}<button${o.device ? "" : ' class="go"'}>${t("connectKey")}</button></div>${o.device ? "</div>" : ""}</form>`,
    { name: "connect", ...(o.target ? { target: o.target } : {}), speak: o.speak, pages: o.pages },
  );
}

/** The button that asks the device. It wakes with the script of the page: before that, a press would be lost. */
const proving = (workspace: Workspace, purpose: string, label: string) => `<button type="button" class="go" disabled data-prove="${prove(workspace, purpose)}">${label}</button>`;

/** The page where somebody signs in to an app made elsewhere. Only their device can say that it is them: an AI may have their key. */
function entrance(workspace: Workspace, o: { app: string; work: boolean; action: string; keep: string; purpose: string; device: boolean; notice: string; target: URL; speak: Voice; pages: Pages }) {
  const t = said(o.speak);
  const title = o.speak.t("enterTitle", { app: o.app });
  return page(title, `<p class="workspace">${escape(workspace.blueprint.name)}</p><h1>${escape(title)}</h1>
     <ul><li>${t(o.work ? "enterWork" : "enterOnly")}</li><li>${t("connectBack", { host: o.target.host || o.target.protocol })}</li></ul>
     <form class="foot" method="post" action="${o.action}">${o.keep}<input type="hidden" name="passkey"><input type="hidden" name="decision" value="yes"><p class="bad" role="alert">${o.device ? o.notice : t("registerFirst")}</p>
     <div class="row"><button name="decision" value="no">${t("enterNot")}</button>${o.device ? proving(workspace, o.purpose, t("enterProve")) : ""}</div></form>`,
    { name: "connect", target: o.target, speak: o.speak, pages: o.pages });
}

export async function handleOauth(workspace: Workspace, request: Request, url: URL, pages: Pages, from = ""): Promise<Response | null> {
  const issuer = url.origin;
  const path = url.pathname;
  // Anyone may send these, so they are kept small.
  const text = async () => new TextDecoder().decode(await readBody(request, BODY_MAX));
  const fields = async () => new URLSearchParams(await text());
  if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp")
    return json({ resource: `${issuer}/mcp`, authorization_servers: [issuer], bearer_methods_supported: ["header"], resource_name: workspace.blueprint.name });
  if (path === "/.well-known/oauth-authorization-server")
    return json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      response_types_supported: ["code"],
      device_authorization_endpoint: `${issuer}/oauth/device`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      grant_types_supported: ["authorization_code", DEVICE_GRANT],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
    });

  // For apps made elsewhere: the same entrance, as OpenID Connect describes it, so that the libraries there are work.
  if (path === "/.well-known/openid-configuration")
    return json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      userinfo_endpoint: `${issuer}/oauth/userinfo`,
      jwks_uri: `${issuer}/oauth/keys`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: ["openid", "profile"],
      claims_supported: ["sub", "name", "preferred_username", "role", "role_name", "roles"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
    });
  if (path === "/oauth/keys" && request.method === "GET") return json(await keysOf(workspace));
  if (path === "/oauth/userinfo") {
    const { actor, scope } = workspace.people.authenticate((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
    return scope.startsWith("app:") ? json(givenTo(workspace, actor)) : problem("invalid_token", "this is not the key of an app", 401);
  }

  if (path === "/oauth/register" && request.method === "POST") {
    if (!workspace.spare("register", from, 30, HOUR)) return problem("temporarily_unavailable", "too many from this address, try again in an hour", 429);
    let body: Data | null = null;
    try {
      body = JSON.parse(await text()) as Data | null;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
    const uris = body?.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(redirectable))
      return problem("invalid_redirect_uri", "redirect_uris must be https, loopback http, or an app scheme");
    makeRoom(workspace, "client", CLIENTS);
    const id = newSecret("client");
    const name = typeof body?.client_name === "string" ? body.client_name.slice(0, 80) : "Unnamed app";
    put(workspace, "client", id, { name, uris }, CLIENT_NEW_MS);
    return json({ client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] }, 201);
  }

  if (path === "/oauth/authorize" && (request.method === "GET" || request.method === "POST")) {
    const form = request.method === "POST" ? await fields() : url.searchParams;
    const accept = request.headers.get("Accept-Language");
    const speak = voice(accept, pages.languages);
    const t = said(speak);
    const wrong = (why: "connectUnknown" | "connectMethod") => page(speak.t("connectBad"), `<h1>${t("connectBad")}</h1><p>${t(why)}</p>`, { status: 400, speak, pages });
    const clientId = form.get("client_id") ?? "";
    const redirect = form.get("redirect_uri") ?? "";
    const app = Object.hasOwn(workspace.blueprint.apps ?? {}, clientId) ? workspace.blueprint.apps![clientId]! : null;
    const client = app ? { name: app.label ?? clientId, uris: app.returns } : read(workspace, "client", clientId);
    // Send nothing to an address until it has been checked.
    if (!client || !redirectable(redirect) || !(client.uris as string[]).some((u) => matches(u, redirect)))
      return wrong("connectUnknown");
    const challenge = form.get("code_challenge") ?? "";
    if (form.get("response_type") !== "code" || form.get("code_challenge_method") !== "S256" || !/^[\w-]{43}$/.test(challenge))
      return wrong("connectMethod");
    const back = (values: Record<string, string>) => {
      const to = new URL(redirect);
      for (const [k, v] of Object.entries({ ...values, iss: issuer })) to.searchParams.set(k, v);
      if (form.get("state")) to.searchParams.set("state", form.get("state")!);
      return new Response(null, { status: 303, headers: { Location: to.href, "Cache-Control": "no-store" } });
    };
    let notice = "";
    const device = workspace.people.hasPasskeys(url.hostname);
    // Nobody is let in unseen: a person shows who they are each time.
    if (app && form.get("prompt") === "none") return back({ error: "login_required" });
    if (request.method === "POST") {
      if (refuses(form)) return back({ error: "access_denied" });
      try {
        const { actor, passkey, code: spent } = whose(workspace, url, form, `connect:${challenge}`, accept, !app);
        const code = newSecret("code");
        if (app) {
          if (!passkey) throw new Error("passkey");
          if (!workspace.people.mayEnter(actor, clientId)) return page(speak.t("connectBad"), `<h1>${t("connectBad")}</h1><p>${t("enterClosed", { app: String(client.name) })}</p>`, { status: 403, speak, pages });
          put(workspace, "code", code, { member: actor.id, app: clientId, client: clientId, redirect, challenge, at: Date.now(), openid: (form.get("scope") ?? "").split(" ").includes("openid"), nonce: form.get("nonce")?.slice(0, 500) }, CODE_MS);
          return back({ code });
        }
        // Somebody uses it, so it stays.
        workspace.db.all("UPDATE oauth SET expires_at = ? WHERE id = ? AND kind = 'client'", new Date(Date.now() + CLIENT_MS).toISOString(), sha256(clientId));
        put(workspace, "code", code, { member: actor.id, proven: passkey, client: clientId, name: client.name, redirect, challenge, ...(spent ? { spent } : {}) }, CODE_MS);
        return back({ code });
      } catch {
        notice = t(refusal(workspace, form));
      }
    }
    const keep = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "nonce"]
      .map((n) => (form.get(n) === null ? "" : `<input type="hidden" name="${n}" value="${escape(form.get(n)!)}">`)).join("");
    if (app) return entrance(workspace, { app: String(client.name), work: !!app.work, action: "/oauth/authorize", keep, purpose: `connect:${challenge}`, device, notice, target: new URL(redirect), speak, pages });
    return permission(workspace, {
      app: String(client.name), about: `<p class="sub">${t("connectBack", { host: new URL(redirect).host || new URL(redirect).protocol })}</p>`,
      action: "/oauth/authorize", keep, purpose: `connect:${challenge}`, device, chats: true, notice, target: new URL(redirect), speak, pages,
    });
  }

  if (path === "/oauth/device" && request.method === "POST" && !url.searchParams.has("code")) {
    if (!workspace.spare("device", from, 30, DEVICE_MS)) return problem("temporarily_unavailable", "too many from this address, try again in ten minutes", 429);
    const form = await fields();
    makeRoom(workspace, "device", DEVICES);
    const secret = newSecret("device");
    const code = newCode();
    put(workspace, "device", secret, { code }, DEVICE_MS);
    put(workspace, "ask", code, { name: (form.get("client_name") || "Obanto CLI").slice(0, 80) }, DEVICE_MS);
    const at = `${issuer}/oauth/device`;
    return json({ device_code: secret, user_code: code, verification_uri: at, verification_uri_complete: `${at}?code=${code}`, expires_in: DEVICE_MS / 1000, interval: 2 });
  }
  if (path === "/oauth/device" && (request.method === "GET" || request.method === "POST")) {
    const accept = request.headers.get("Accept-Language");
    const speak = voice(accept, pages.languages);
    const t = said(speak);
    const code = (url.searchParams.get("code") ?? "").toUpperCase();
    const asked = read(workspace, "ask", code);
    if (!asked || asked.member || asked.declined) return page(speak.t("connectBad"), `<h1>${t("connectBad")}</h1><p>${t("connectEnded")}</p>`, { status: 404, speak, pages });
    let notice = "";
    if (request.method === "POST") {
      const form = await fields();
      const settle = (answer: Data) => workspace.db.all("UPDATE oauth SET body = ? WHERE id = ? AND kind = 'ask'", JSON.stringify({ ...asked, ...answer }), sha256(code));
      if (refuses(form)) {
        settle({ declined: true });
        return page(speak.t("done_declined"), `<div class="mark"></div><h1>${t("done_declined")}</h1><p>${t("close")}</p>`, { speak, pages });
      }
      try {
        const { actor, code: spent } = whose(workspace, url, form, `connect:${code}`, accept);
        settle({ member: actor.id, ...(spent ? { spent } : {}) });
        return page(speak.t("connectDone"), `<div class="mark yes"></div><h1>${t("connectDone")}</h1><p>${t("connectGoBack")}</p>`, { speak, pages });
      } catch {
        notice = t(refusal(workspace, form));
      }
    }
    return permission(workspace, {
      app: String(asked.name), about: `<code class="big">${escape(code)}</code><p>${t("connectCode")}</p>`, action: `/oauth/device?code=${code}`, keep: "", purpose: `connect:${code}`,
      device: workspace.people.hasPasskeys(url.hostname), chats: false, notice, speak, pages,
    });
  }

  if (path === "/oauth/revoke" && request.method === "POST") {
    workspace.people.endKey((await fields()).get("token") ?? "");
    return json({});
  }

  if (path === "/oauth/token" && request.method === "POST") {
    const form = await fields();
    if (form.get("grant_type") === DEVICE_GRANT) {
      const secret = form.get("device_code") ?? "";
      const asked = workspace.db.tx(() => {
        const code = read(workspace, "device", secret)?.code;
        const found = code ? read(workspace, "ask", String(code)) : null;
        if (found?.member || found?.declined) workspace.db.all("DELETE FROM oauth WHERE id IN (?, ?)", sha256(secret), sha256(String(code)));
        return found;
      });
      if (!asked) return problem("expired_token", "the code has expired or was used");
      if (asked.declined) return problem("access_denied", "the person declined");
      if (!asked.member) return problem("authorization_pending", "the person has not answered yet");
      if (!workspace.people.member(String(asked.member))) return problem("invalid_grant", "the member is gone");
      return keyed(workspace, asked.spent ? { code: String(asked.spent) } : { member: String(asked.member) }, String(asked.name), "cli");
    }
    if (form.get("grant_type") === CODE_GRANT) return keyed(workspace, { code: sha256(form.get("code") ?? "") }, (form.get("client_name") || "Obanto CLI").slice(0, 80), "cli");
    if (form.get("grant_type") !== "authorization_code") return problem("unsupported_grant_type", "authorization_code or device_code");
    const secret = form.get("code") ?? "";
    // Reading a code deletes it. It never works twice, whether or not it succeeds.
    const code = workspace.db.tx(() => {
      const found = read(workspace, "code", secret);
      workspace.db.all("DELETE FROM oauth WHERE id = ? AND kind = 'code'", sha256(secret));
      return found;
    });
    const verifier = form.get("code_verifier") ?? "";
    if (!code || code.client !== form.get("client_id") || code.redirect !== form.get("redirect_uri") ||
      createHash("sha256").update(verifier).digest("base64url") !== code.challenge)
      return problem("invalid_grant", "the code is not valid");
    if (!workspace.people.member(String(code.member))) return problem("invalid_grant", "the member is gone");
    if (code.app) {
      const member = workspace.people.member(String(code.member))!;
      // The blueprint may have changed since the page was open.
      if (!workspace.people.mayEnter(member, String(code.app))) return problem("invalid_grant", "this member may not sign in to the app");
      const { key, seconds } = workspace.people.appKey(member.id, String(code.app));
      return json({ access_token: key, token_type: "Bearer", expires_in: seconds, ...(code.openid ? { scope: "openid profile", id_token: await signedAs(workspace, member, { iss: issuer, aud: String(code.app), at: Number(code.at), nonce: code.nonce as string | undefined }) } : {}) });
    }
    return keyed(workspace, code.spent ? { code: String(code.spent) } : { member: String(code.member) }, `${String(code.name)} (MCP)`, "mcp", (id) => {
      // A device check while connecting counts as the one at the start of the work.
      if (code.proven) workspace.people.startSession(workspace.people.member(String(code.member))!, id, String(code.member));
    });
  }
  return null;
}
