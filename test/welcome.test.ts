import assert from "node:assert/strict";
import { test } from "node:test";
import { handle } from "../src/http.ts";
import type { Data } from "../src/types.ts";
import { open } from "./helpers.ts";

const site = "https://w.example";
const shop = {
  name: "Midori (Works)", description: "Secret plans",
  collections: { quotes: { label: "Quotes", fields: { title: { type: "text", required: true } } } },
  roles: { staff: { label: "Staff", can: { quotes: { read: true } } } },
} as unknown as Data;

function start() {
  const t = open(shop);
  const at = (path: string) => handle(new Request(site + path), { workspace: t.workspace, blobs: null } as never);
  return { at };
}

test("an AI reads how to connect, without a key, and nothing of what is in the workspace", async () => {
  const t = start();
  const answer = await t.at("/llms.txt");
  assert.equal(answer.status, 200);
  assert.match(answer.headers.get("Content-Type")!, /^text\/plain/);
  const text = await answer.text();
  assert.match(text, /^# Midori \(Works\)\n/);
  for (const secret of ["Secret plans", "quotes", "Quotes", "staff", "Staff", "obnt_"]) assert.equal(text.includes(secret), false, secret);
  const link = new URL(/https:\/\/claude\.ai\/\S+/.exec(text)![0]);
  assert.equal(link.searchParams.get("connectorName"), "Midori (Works)");
  assert.equal(link.searchParams.get("connectorUrl"), `${site}/mcp`);
  assert.match(text, /Never register for them/);
});

test("an AI that opens the link of an invitation is told where to read", async () => {
  const t = start();
  for (const path of ["/join", "/"]) assert.ok((await (await t.at(path)).text()).includes(`${site}/llms.txt`), path);
  assert.equal((await (await t.at("/ask/tx_1")).text()).includes("llms.txt"), false, "a confirmation is no way in");
});
