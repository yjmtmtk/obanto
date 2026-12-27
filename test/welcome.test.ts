import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { handle } from "../src/http.ts";
import type { Data } from "../src/types.ts";
import { banto, device, open, owner, refuses } from "./helpers.ts";

const site = "https://w.example";
const shop = {
  name: "Midori (Works)", description: "Secret plans",
  collections: { quotes: { label: "Quotes", fields: { title: { type: "text", required: true } } } },
  roles: { staff: { label: "Staff", can: { quotes: { read: true } } } },
} as unknown as Data;

function start() {
  const t = open(shop);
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
  return { ...t, at, post, register, approve, invite, enter, connect, ask, phone };
}
const sato = { member: "sato", name: "Sato", role: "staff" };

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
  const invited = await t.invite(sato, "ja");
  assert.match(invited.text, /^Satoさん\n\nMidori \(Works\)のYamadaです。/);
  assert.ok(invited.text.includes(invited.code) && invited.text.includes(`${site}/llms.txt`));
  assert.equal(invited.text.includes("/join"), false, "nothing in it registers a device");
  // The whole letter pasted works as well as the code.
  const [one, two] = [await t.connect(() => ({ key: invited.text.replace(/\n/g, "") })), await t.connect(() => ({ key: invited.code }))];
  const { access_token: key } = await one!();
  assert.equal((await two!()).error, "invalid_grant", "two pages open at once make one connection");
  assert.equal(await t.connect(() => ({ key: invited.code })), null);
  const { you } = await t.ask(key, "describe");
  assert.deepEqual([you.id, you.role, you.kind, you.device, you.confirmsInChatUntil], ["sato", "staff", "agent", false, undefined]);
});

test("the code opens nothing else, and above all registers no device", async () => {
  const t = start();
  await t.enter();
  const { code } = await t.invite(sato);
  assert.equal((await t.post("/join", { key: code })).error.code, "forbidden");
  assert.equal((await t.post("/join", { key: code, passkey: device(site).create("x") })).error.code, "forbidden");
  for (const path of ["/api/describe", "/mcp"]) assert.equal((await t.at(path, {}, { Authorization: `Bearer ${code}` })).status, 403, path);
  assert.ok(await t.connect(() => ({ key: code })), "and trying used nothing up");
});

test("an AI with a command line takes its key for the code, without a page", async () => {
  const t = start();
  await t.enter();
  const { code } = await t.invite(sato);
  const redeem = () => t.post("/oauth/token", new URLSearchParams({ grant_type: "urn:obanto:invitation", code }));
  const { access_token } = await redeem();
  assert.equal((await redeem()).error, "invalid_grant");
  assert.equal(t.workspace.people.authenticate(access_token).scope, "cli");
  assert.equal((await t.ask(access_token, "describe")).you.id, "sato");
});

test("a device comes later, through the owner; from then on it connects any AI without a code", async () => {
  const t = start();
  await t.enter();
  const { access_token: key } = await t.post("/oauth/token", new URLSearchParams({ grant_type: "urn:obanto:invitation", code: (await t.invite(sato)).code }));
  const spare = (await t.approve(await t.ask(key, "invite"))).code;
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
    assert.equal((await t.ask(token.access_token, "describe")).you.id, "sato");
  }
  assert.equal((await t.ask(key, "describe")).you.device, undefined, "the first connection goes on");
});

test("only the owner invites others, whatever is sent along", () => {
  const t = start();
  const staff = t.member("sato", "staff");
  t.member("mori", "staff");
  for (const input of [{ member: "mori" }, { member: "owner", device: true }, { member: "new", name: "N", role: "staff" }, { role: "owner" }, { people: [{ member: "sato" }] }]) refuses("forbidden", () => t.do(staff, "invite", input));
  assert.equal(t.do(staff, "invite", { device: true }).state, "waiting", "not even a person registers a device for themselves unasked");
});

test("who gets a link that registers a device", async () => {
  const t = start();
  await t.enter();
  const first = await t.invite({ ...sato, device: true });
  assert.match(first.text, /Once you have registered, give this whole message to the AI you use/);
  await t.register(first.url.split("#")[1]);
  const many = await t.invite({ people: [{ member: "sato" }, { member: "mori", name: "Mori", role: "staff" }, { member: "aoi", name: "Aoi", role: "owner" }, { member: "ken", name: "Ken", role: "staff", terms: { staff: { from: "2027-03-01" } } }] });
  assert.deepEqual(many.people.map((p: Data) => p.invite), ["device", "ai", "device", "device"]);
  assert.equal(many.people[0].text, undefined, "whoever has a device needs only the link for another");
  assert.equal((await t.invite({ member: "owner" })).text, undefined);
});

test("an owner who never said their name writes in the name of the workspace", async () => {
  const t = start();
  await t.enter();
  t.do(owner, "save_member", { id: "owner", name: "Owner", role: "owner" });
  assert.match((await t.invite(sato)).text, /This is Midori \(Works\)\./);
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
