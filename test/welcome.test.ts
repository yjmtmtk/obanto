import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { handle } from "../src/entry/http.ts";
import type { Data } from "../src/common/types.ts";
import { banto, device, open, owner, refuses } from "./helpers.ts";

const site = "https://w.example";
const shop = {
  name: "Midori (Works)", description: "Secret plans",
  collections: { quotes: { label: "Quotes", fields: { title: { type: "text", required: true } } }, crew: { title: "name", fields: { name: { type: "text" }, from: { type: "date" } } } },
  roles: { staff: { label: "Staff", of: "crew", signIn: true, where: "from == null or from <= today()", can: { quotes: { read: true } } } },
} as unknown as Data;

function start() {
  const t = open(shop);
  /** Somebody on the list of people. Gives the id to invite them by. */
  const hire = (name: string, more: Data = {}): string => t.do(owner, "create", { collection: "crew", data: { name, ...more } }).record.id;
  const sato = hire("Sato");
  const at = (path: string, body?: Data | URLSearchParams, more: Record<string, string> = {}) => handle(new Request(site + path, {
    method: body ? "POST" : "GET", headers: { Origin: site, ...(body && !(body instanceof URLSearchParams) ? { "Content-Type": "application/json" } : {}), ...more },
    ...(body ? { body: body instanceof URLSearchParams ? body : JSON.stringify(body) } : {}),
  }), { workspace: t.workspace, blobs: null, origin: "1.2.3.4" } as never);
  const post = async (path: string, body: Data | URLSearchParams, more?: Record<string, string>) => (await (await at(path, body, more)).json()) as any;
  const phone = device(site);
  const register = async (key: string, on = device(site)) => (await post("/join", { key, passkey: on.create((await post("/join", { key })).challenge) }), on);
  /** The owner approves on their phone, as the page does. */
  const approve = async ({ change }: Data, lang = "en") => {
    const seen = await post(`/ask/${change}`, {});
    return (await post(`/ask/${change}`, { round: seen.round, answer: "approve", passkey: phone.get(seen.challenges.approve) }, { "Accept-Language": lang })).result;
  };
  const invite = (input: Data, lang?: string) => approve(t.do(banto, "invite", input), lang);
  const enter = async () => (await register(t.workspace.people.newKey("owner", "first", "join", 3).key, phone), t.do(owner, "save_member", { id: "owner", name: "Yamada", role: "owner" }));
  /** An app such as claude.ai: answer fills in the page. Gives what the app gets for it. */
  const connect = async (answer: (proof: string) => Record<string, string>) => {
    const back = "https://claude.ai/api/mcp/auth_callback";
    const { client_id } = await post("/oauth/register", { client_name: "Claude", redirect_uris: [back] });
    const code_challenge = createHash("sha256").update("v".repeat(43)).digest("base64url");
    const asked = { client_id, redirect_uri: back, response_type: "code", code_challenge, code_challenge_method: "S256" };
    const html = await (await at(`/oauth/authorize?${new URLSearchParams(asked)}`)).text();
    const done = await at("/oauth/authorize", new URLSearchParams({ ...asked, decision: "yes", ...answer(/data-prove="([^"]+)"/.exec(html)?.[1] ?? "") }));
    const code = new URL(done.headers.get("Location") ?? site).searchParams.get("code");
    return code ? () => post("/oauth/token", new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri: back, code_verifier: "v".repeat(43) })) : null;
  };
  const ask = async (key: string, name: string, args: Data = {}) => JSON.parse((await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream" })).result.content[0].text);
  return { ...t, hire, sato, at, post, register, approve, invite, enter, connect, ask, phone };
}

test("an AI reads how to connect, without a key, and nothing of what is in the workspace", async () => {
  const t = start();
  const answer = await t.at("/llms.txt");
  assert.equal(answer.status, 200);
  assert.match(answer.headers.get("Content-Type")!, /^text\/plain/);
  const text = await answer.text();
  assert.match(text, /^# Midori \(Works\)\n/);
  for (const secret of ["Secret plans", "quotes", "Quotes", "staff", "Staff"]) assert.equal(text.includes(secret), false, secret);
  const link = new URL(/https:\/\/claude\.ai\/\S+/.exec(text)![0]);
  assert.equal(link.searchParams.get("connectorName"), "Midori (Works)");
  assert.equal(link.searchParams.get("connectorUrl"), `${site}/mcp`);
  assert.match(text, /Never open it for them/);
});

test("an AI that opens the link of an invitation is told where to read", async () => {
  const t = start();
  for (const path of ["/join", "/"]) assert.ok((await (await t.at(path)).text()).includes(`${site}/llms.txt`), path);
  assert.equal((await (await t.at("/ask/tx_1")).text()).includes("llms.txt"), false, "a confirmation is no way in");
});

test("the code of an invitation connects one AI, on the page, once, and proves nobody's device", async () => {
  const t = start();
  await t.enter();
  const invited = await t.invite({ member: t.sato }, "ja");
  assert.match(invited.text, /^Satoさん\n\nMidori \(Works\)のYamadaです。/);
  assert.ok(invited.text.includes(invited.code) && invited.text.includes(`${site}/llms.txt`));
  assert.equal(invited.text.includes("/join"), false, "nothing in it registers a device");
  // The whole letter pasted works as well as the code.
  const [one, two] = [await t.connect(() => ({ key: invited.text.replace(/\n/g, "") })), await t.connect(() => ({ key: invited.code }))];
  const { access_token: key } = await one!();
  assert.equal((await two!()).error, "invalid_grant", "two pages open at once make one connection");
  assert.equal(await t.connect(() => ({ key: invited.code })), null);
  const { you } = await t.ask(key, "describe");
  assert.deepEqual([you.id, you.role, you.kind, you.device, you.confirmsInChatUntil], [t.sato, "staff", "agent", false, undefined]);
});

test("the code opens nothing else, and above all registers no device", async () => {
  const t = start();
  await t.enter();
  const { code } = await t.invite({ member: t.sato });
  assert.equal((await t.post("/join", { key: code })).error.code, "forbidden");
  assert.equal((await t.post("/join", { key: code, passkey: device(site).create("x") })).error.code, "forbidden");
  for (const path of ["/api/describe", "/mcp"]) assert.equal((await t.at(path, {}, { Authorization: `Bearer ${code}` })).status, 403, path);
  assert.ok(await t.connect(() => ({ key: code })), "and trying used nothing up");
});

test("an AI with a command line takes its key for the code, without a page", async () => {
  const t = start();
  await t.enter();
  const { code } = await t.invite({ member: t.sato });
  const redeem = () => t.post("/oauth/token", new URLSearchParams({ grant_type: "urn:obanto:invitation", code }));
  const { access_token } = await redeem();
  assert.equal((await redeem()).error, "invalid_grant");
  assert.equal(t.workspace.people.authenticate(access_token).scope, "cli");
  assert.equal((await t.ask(access_token, "describe")).you.id, t.sato);
});

test("a device comes later, through the owner; from then on it connects any AI without a code", async () => {
  const t = start();
  await t.enter();
  const { access_token: key } = await t.post("/oauth/token", new URLSearchParams({ grant_type: "urn:obanto:invitation", code: (await t.invite({ member: t.sato })).code }));
  const spare = (await t.ask(key, "invite")).code;
  assert.match(spare, /^obnt_/, "a second AI, before there is a device");
  const asked = await t.ask(key, "invite", { device: true });
  assert.equal(asked.state, "waiting");
  assert.equal(asked.yourPersonCanDecide, false);
  const { url, text } = await t.approve(asked);
  assert.ok(text.includes(url) && /Don’t give it to an AI/.test(text));
  assert.equal(JSON.stringify([await t.ask(key, "changes", { change: asked.change }), await t.ask(key, "changes")]).includes("obnt_"), false, "the AI that asked never sees the link");
  const phone = await t.register(url.split("#")[1]);
  assert.equal(await t.connect(() => ({ key: spare })), null, "codes nobody used end with the first device");
  for (let i = 0; i < 2; i++) {
    const token = await (await t.connect((proof) => ({ passkey: JSON.stringify(phone.get(proof)) })))!();
    assert.equal((await t.ask(token.access_token, "describe")).you.id, t.sato);
  }
  assert.equal((await t.ask(key, "describe")).you.device, undefined, "the first connection goes on");
});

test("only the owner invites others, whatever is sent along", () => {
  const t = start();
  const staff = t.workspace.people.member(t.sato)!, mori = t.hire("Mori");
  for (const input of [{ member: mori }, { member: "owner", device: true }, { member: "new", name: "N", role: "banto" }, { role: "owner" }, { people: [{ member: t.sato }] }]) refuses("forbidden", () => t.do(staff, "invite", input));
  assert.equal(t.do(staff, "invite", { device: true }).state, "waiting", "not even a person registers a device for themselves unasked");
});

test("who gets a link that registers a device", async () => {
  const t = start();
  await t.enter();
  const first = await t.invite({ member: t.sato, device: true });
  assert.match(first.text, /Once you have registered, give this whole message to the AI you use/);
  await t.register(first.url.split("#")[1]);
  const many = await t.invite({ people: [{ member: t.sato }, { member: t.hire("Mori") }, { member: "aoi", name: "Aoi", role: "owner" }, { member: t.hire("Ken", { from: "2027-03-01" }) }] });
  assert.deepEqual(many.people.map((p: Data) => p.invite), ["device", "ai", "device", "device"]);
  assert.equal(many.people[0].text, undefined, "whoever has a device needs only the link for another");
  assert.equal((await t.invite({ member: "owner" })).text, undefined);
});

test("an owner who never said their name writes in the name of the workspace", async () => {
  const t = start();
  await t.enter();
  t.do(owner, "save_member", { id: "owner", name: "Owner", role: "owner" });
  assert.match((await t.invite({ member: t.sato })).text, /This is Midori \(Works\)\./);
});

test("an AI has the first word while a workspace keeps nothing, and only the one that may set it up", async () => {
  const t = open();
  const tell = async (role: "banto" | "owner" | "staff") => {
    const member = role === "staff" ? "mori" : role;
    if (role === "staff") t.workspace.db.all("INSERT INTO members(id,name,kind,role,created_at) VALUES('mori','Mori','person','staff','2026-01-01')");
    const { key } = t.workspace.people.newKey(member, "test", "mcp", 3);
    const reply = await handle(new Request(`${site}/mcp`, {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "x", version: "1" } } }),
    }), { workspace: t.workspace, blobs: null, origin: "1.2.3.4" } as never);
    return ((await reply.json()) as any).result.instructions as string;
  };
  const { begin } = t.do(banto, "describe");
  assert.match(begin, /the first word is yours/);
  assert.match(begin, /has no name yet/);
  assert.equal(begin.includes("New workspace"), false, "nobody named it so");
  for (const role of ["banto", "owner"] as const) assert.ok((await tell(role)).includes(begin), role);
  assert.equal((await tell("staff")).includes("first word"), false, "whoever cannot set it up is not asked to");
  assert.equal(t.do(owner, "describe").begin, undefined, "a program with the key of a person");
  assert.equal(t.do(banto, "describe", { as: "public" }).begin, undefined);
  t.do(banto, "apply", { patch: { name: "Midori" } });
  assert.match(t.do(banto, "describe").begin, /"Midori" is ready and still empty/);
  t.do(banto, "apply", { patch: { collections: { jobs: { fields: { title: { type: "text" } } } } } });
  assert.equal(t.do(banto, "describe").begin, undefined, "from the first collection on, it is quiet");
  assert.equal((await tell("banto")).includes("first word"), false);
});

const redeem = (t: ReturnType<typeof start>, code: string) => t.post("/oauth/token", new URLSearchParams({ grant_type: "urn:obanto:invitation", code }));

test("an AI that is connected lets in the next one of its person, and nobody is asked", async () => {
  const t = start();
  await t.enter();
  const { access_token: first } = await redeem(t, (await t.invite({ member: t.sato })).code);
  const older = await t.ask(first, "invite");
  const made = await t.ask(first, "invite", { member: t.sato, device: false });
  assert.deepEqual([made.invite, made.url, made.text], ["ai", `${site}/llms.txt`, undefined]);
  assert.match(made.message, /within an hour/);
  assert.equal(t.do(owner, "changes", { state: "waiting" }).changes.length, 0);
  assert.ok((await redeem(t, older.code)).error, "one at a time");
  const { access_token: second } = await redeem(t, made.code);
  const { you } = await t.ask(second, "describe");
  assert.deepEqual([you.id, you.role, you.kind], [t.sato, "staff", "agent"]);
  const late = await t.ask(second, "invite");
  t.advance(61 * 60_000);
  assert.ok((await redeem(t, late.code)).error, "it works for an hour");
  const [stopped] = t.do(owner, "members").people.find((m: Data) => m.id === t.sato).keys.filter((k: Data) => k.scope === "cli");
  assert.equal(t.do(owner, "revoke_key", { id: stopped.id }).connections.length, 1, "whoever stops one hears of those that came after it");
});

test("whoever can do more than a code may pass on, or needs none, gets none unasked", async () => {
  const t = start();
  await t.enter();
  assert.ok(t.do(banto, "invite", { member: "owner" }).state === "waiting");
  refuses("invalid", () => t.do(banto, "invite", {}));
  const { url } = await t.invite({ member: t.sato, device: true });
  await t.register(url.split("#")[1]);
  const ai = t.workspace.people.member(t.sato, "agent")!;
  assert.equal(t.do(ai, "invite", {}).state, "waiting", "their device lets in any AI");
  const mori = t.workspace.people.member(t.hire("Mori"), "agent")!;
  assert.equal(t.do(mori, "invite", { device: true }).state, "waiting");
  refuses("forbidden", () => t.do(mori, "invite", { member: t.sato }));
});

test("a connection goes on while it is used, and ends after 90 days without", async () => {
  const t = start();
  await t.enter();
  const answer = await redeem(t, (await t.invite({ member: t.sato })).code);
  assert.equal(answer.expires_in, undefined, "an app that was told a day would stop on it");
  for (let i = 0; i < 3; i++) {
    t.advance(80 * 86_400_000);
    assert.equal((await t.ask(answer.access_token, "describe")).you.id, t.sato);
  }
  t.advance(91 * 86_400_000);
  assert.equal((await t.at("/mcp", {}, { Authorization: `Bearer ${answer.access_token}` })).status, 401);
});

test("a used invitation that comes back says that somebody else may have been first, and is written down once", async () => {
  const t = start();
  await t.enter();
  const { code } = await t.invite({ member: t.sato });
  await redeem(t, code);
  for (let i = 0; i < 2; i++) assert.match((await redeem(t, code)).error_description, /somebody else did/);
  const found = t.do(owner, "changes").changes.filter((c: Data) => c.op === "code_again");
  assert.equal(found.length, 1);
  const keys = t.do(owner, "members").people.find((m: Data) => m.id === t.sato).keys;
  assert.equal(keys.find((k: Data) => k.scope === "connect").usedBy, keys.find((k: Data) => k.scope === "cli").id);
  assert.ok(keys.find((k: Data) => k.scope === "connect").triedAgainAt);
  assert.equal((await redeem(t, "obnt_none")).error_description.includes("somebody else"), false);
});

test("an invitation works for 7 days", async () => {
  const t = start();
  await t.enter();
  const [early, late] = [(await t.invite({ member: t.sato })).code, (await t.invite({ member: t.hire("Mori") })).code];
  t.advance(6.9 * 86_400_000);
  assert.ok((await redeem(t, early)).access_token);
  t.advance(0.2 * 86_400_000);
  assert.ok((await redeem(t, late)).error);
});

test("the owner sets how long invitations work and how long connections last without use", async () => {
  const t = start();
  await t.enter();
  const day = 86_400_000;
  const set = (patch: Data) => t.do(banto, "apply", { patch });
  const works = async (key: string) => (await t.at("/mcp", {}, { Authorization: `Bearer ${key}` })).status !== 401;
  for (const patch of [{ invitations: "91d" }, { invitations: "0h" }, { invitations: "forever" }, { connections: "12h" }, { connections: "soon" }]) refuses("invalid", () => set(patch));
  for (const patch of [{ invitations: "30d" }, { connections: "91d" }, { connections: "forever" }]) assert.equal(set(patch).state, "waiting", "longer asks");

  const before = await t.invite({ member: t.hire("Mori") });
  assert.match(before.text, /within 7 days/);
  assert.notEqual(set({ invitations: "1d" }).state, "waiting");
  const made = await t.invite({ member: t.sato });
  assert.match(made.text, /within 1 day\./);
  assert.match((await t.invite({ member: t.hire("Ota") }, "ja")).text, /使えるのは1日以内/);
  assert.match(await (await t.at("/join")).text(), /works once, within 1 day\./);
  const { access_token: key } = await redeem(t, made.code);
  const late = await t.invite({ member: t.hire("Abe") });
  t.advance(1.1 * day);
  assert.ok((await redeem(t, late.code)).error);
  const { access_token: idle } = await redeem(t, before.code);
  assert.ok(idle, "one that was sent keeps the time it says");

  t.advance(40 * day);
  assert.ok(await works(key));
  assert.notEqual(set({ connections: "30d" }).state, "waiting");
  assert.ok(await works(key), "used just now");
  assert.equal(await works(idle), false, "not used for 40 days");
  t.advance(29 * day);
  assert.ok(await works(key));
  t.do(owner, "apply", { patch: { connections: "forever" } });
  t.advance(900 * day);
  assert.ok(await works(key));
  set({ connections: "1d" });
  for (let i = 0; i < 30; i++) {
    t.advance(0.9 * day);
    assert.ok(await works(key), "going on from use to use");
  }
  t.advance(1.1 * day);
  assert.equal(await works(key), false);
});
