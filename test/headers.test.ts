import assert from "node:assert/strict";
import { test } from "node:test";
import { work } from "../src/hosts/work.ts";
import type { Data } from "../src/common/types.ts";
import { banto, inUse, open, owner, refuses } from "./helpers.ts";

const mail = {
  name: "Mail",
  collections: { letters: { fields: { to: { type: "text" }, text: { type: "text" } } } },
  hooks: { post: { on: "letters.create", url: "https://mail.example/emails", headers: { Authorization: "Bearer $MAIL_KEY", "X-From": "shop" }, body: { to: "=to", text: "=text" } } },
} as unknown as Data;
type Sent = { url: string; headers: Record<string, string>; body: string };

function ready(answer: (n: number) => Response = () => new Response("{}")) {
  const w = open(mail);
  const sent: Sent[] = [];
  const round = (secrets: Record<string, string> = { MAIL_KEY: "re_secret" }) => work({ workspace: w.workspace, blobs: null } as never, secrets, (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
    return answer(sent.length);
  }) as never);
  const write = () => w.do(owner, "create", { collection: "letters", data: { to: "a@x.example", text: "Hello" } });
  const later = (seconds: number) => { w.clock.now = new Date(w.clock.now.getTime() + seconds * 1000); };
  const outbox = () => w.do(owner, "messages").messages as Data[];
  return { ...w, sent, round, write, later, outbox };
}

test("a hook sends a key from the environment, and nobody reads it here", async () => {
  const t = ready();
  t.write();
  await t.round();
  assert.equal(t.sent[0]!.headers.Authorization, "Bearer re_secret");
  assert.equal(t.sent[0]!.headers["X-From"], "shop");
  assert.equal(t.sent[0]!.headers["Idempotency-Key"], t.sent[0]!.headers["Obanto-Message"]);
  assert.deepEqual(JSON.parse(t.sent[0]!.body), { to: "a@x.example", text: "Hello" });
  assert.equal(t.outbox()[0]!.state, "sent");
  assert.ok(!JSON.stringify([t.do(owner, "blueprint"), t.outbox(), t.db.all("SELECT * FROM outbox")]).includes("re_secret"));
});

test("without the key nothing is sent, and it goes on once the key is there", async () => {
  const t = ready();
  t.write();
  await t.round({});
  assert.equal(t.sent.length, 0);
  assert.match(String(t.outbox()[0]!.error), /MAIL_KEY is not set/);
  t.later(60);
  await t.round();
  assert.equal(t.sent.length, 1);
});

test("what the other side says is kept without the key, until the message arrives", async () => {
  const t = ready((n) => (n === 1 ? new Response('{"message":\n"The key re_secret may not send from shop"}', { status: 422 }) : new Response("{}")));
  t.write();
  await t.round();
  assert.equal(t.outbox()[0]!.error, 'HTTP 422: {"message": "The key … may not send from shop"}');
  t.later(60);
  await t.round();
  assert.equal(t.sent[1]!.headers["Idempotency-Key"], t.sent[0]!.headers["Idempotency-Key"]);
  assert.equal(t.outbox()[0]!.error, null);
});

test("too many at once is no failed try, and the time the other side names is kept", async () => {
  const t = ready((n) => (n <= 12 ? new Response(null, { status: 429, headers: { "Retry-After": "5" } }) : new Response("{}")));
  t.write();
  for (let i = 0; i < 12; i++) { await t.round(); t.later(3); await t.round(); assert.equal(t.sent.length, i + 1); t.later(3); }
  await t.round();
  assert.deepEqual([t.outbox()[0]!.state, t.outbox()[0]!.attempts], ["sent", 1]);
  const never = ready(() => new Response(null, { status: 429 }));
  never.write();
  never.later(25 * 3600);
  for (let i = 0; i < 9; i++) { await never.round(); never.later(7 * 3600); }
  assert.equal(never.outbox()[0]!.state, "failed");
});

test("a key goes only where the hook sends to, and only over https", async () => {
  const t = ready();
  t.write();
  t.do(owner, "apply", { patch: { hooks: { post: { url: "https://other.example/emails", headers: { Authorization: "Bearer $OTHER_KEY" } } } } });
  await t.round({ MAIL_KEY: "one", OTHER_KEY: "two" });
  assert.equal(t.sent[0]!.url, "https://mail.example/emails");
  assert.equal(t.sent[0]!.headers.Authorization, undefined);
  t.do(owner, "apply", { patch: { hooks: { post: { url: "http://other.example/emails" } } } });
  t.write();
  await t.round({ OTHER_KEY: "two" });
  assert.equal(t.sent.length, 1);
  assert.match(String(t.outbox()[0]!.error), /https/);
});

test("a secret does not belong in the blueprint, and Obanto's own headers stay its own", () => {
  const { do: run, workspace } = open(mail);
  const bad = (headers: Data, message: RegExp) => assert.match(JSON.stringify(refuses("invalid", () => run(owner, "apply", { patch: { hooks: { post: { headers } } } })).toJSON()), message);
  bad({ Authorization: "Bearer re_123" }, /environment variable/);
  bad({ "X-Api-Key": "abc" }, /environment variable/);
  bad({ "X-A": "$OBANTO_SETUP" }, /setting of Obanto/);
  bad({ "Obanto-Signature": "x" }, /set by Obanto/);
  bad({ Host: "x" }, /set by Obanto/);
  bad({ "X-A": "a\r\nX-B: b" }, /one line/);
  bad({ "X A": "a" }, /no name/);
  inUse(workspace);
  assert.equal(run(banto, "apply", { patch: { hooks: { post: { headers: { "X-From": "other" } } } } }).state, "waiting");
  workspace.post.hasSecret = () => false;
  assert.match(JSON.stringify(run(owner, "apply", { patch: { description: "x" } }).notes), /hook post sends nothing until the environment variable MAIL_KEY/);
});
