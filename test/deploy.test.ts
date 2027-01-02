import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { bundled } from "./worker.ts";
import { cli, owner, preset } from "./helpers.ts";
import { openLocal } from "../src/hosts/node.ts";
import { nearOf } from "../src/hosts/near.ts";
import { call } from "../src/entry/ops.ts";
import { reach } from "../src/cli/reach.ts";


test("a workspace moves from a folder to Cloudflare with one command, and a second one only updates it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "obanto-deploy-"));
  const calls: string[][] = [];
  const taken = new Set(["mine"]);
  let mf: Miniflare | null = null;
  // Cloudflare in front of it: some of its machines do not know a new address yet.
  let asked = 0, strays = 0;
  const edge = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    if (asked++ % 2 === 0) return strays++, void res.writeHead(404, { "Content-Type": "text/html; charset=UTF-8" }).end("<!DOCTYPE html><title>Page not found</title>");
    const { host: _, connection: __, "transfer-encoding": ___, ...headers } = req.headers as Record<string, string>;
    const reply = await mf!.dispatchFetch(`http://127.0.0.1:${(edge.address() as { port: number }).port}${req.url}`, { method: req.method!, headers, ...(parts.length ? { body: Buffer.concat(parts) } : {}) });
    res.writeHead(reply.status, Object.fromEntries(reply.headers as unknown as Iterable<[string, string]>)).end(Buffer.from(await reply.arrayBuffer()));
  });
  await new Promise<void>((r) => edge.listen(0, "127.0.0.1", r));
  // Stands in for wrangler. Deploying starts the Worker of the written configuration on workerd.
  const control = createServer(async (req, res) => {
    let text = "";
    for await (const part of req) text += part;
    const { args, secrets } = JSON.parse(text) as { args: string[]; secrets: Record<string, string> };
    calls.push(args);
    const answer = (code: number, more = {}) => res.end(JSON.stringify({ code, ...more }));
    if (args[0] === "deployments") return taken.has(args[3]!) ? answer(0) : answer(1, { text: "This Worker does not exist on your account. [code: 10007]" });
    if (args[0] !== "deploy") return answer(0, { text: "ok" });
    const config = JSON.parse(readFileSync(args[2]!, "utf8"));
    if (!mf) {
      mf = new Miniflare(convertV4MiniflareOptions({
        ...(await bundled(config.main)), compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
        durableObjects: { WORKSPACE: { className: config.durable_objects.bindings[0].class_name, useSQLite: true } }, r2Buckets: [config.r2_buckets[0].binding], bindings: secrets,
      }));
    }
    await mf.ready;
    answer(0, { url: `http://127.0.0.1:${(edge.address() as { port: number }).port}` });
  });
  await new Promise<void>((r) => control.listen(0, "127.0.0.1", r));
  const stand = join(folder, "wrangler.mjs");
  writeFileSync(stand, `import { readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2), at = args.indexOf("--secrets-file");
const answer = await (await fetch("http://127.0.0.1:${(control.address() as { port: number }).port}", { method: "POST", body: JSON.stringify({ args, secrets: at < 0 ? {} : JSON.parse(readFileSync(args[at + 1], "utf8")) }) })).json();
if (answer.text) console.log(answer.text);
if (answer.url) writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, JSON.stringify({ type: "deploy", targets: [answer.url] }) + "\\n");
process.exit(answer.code);`);
  const obanto = (...args: string[]) => new Promise<{ code: number; text: string }>((resolve) => {
    let text = "";
    const child = spawn(process.execPath, [cli, ...args, "--dir", workspace], { env: { ...process.env, OBANTO_WRANGLER: stand, OBANTO_PATIENCE: "5000" }, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => (text += part));
    child.on("close", (code) => resolve({ code: code!, text }));
  });
  const workspace = join(folder, "My Workspace");
  try {
    assert.equal((await obanto("init", workspace)).code, 0);
    const servers = () => JSON.parse(readFileSync(join(workspace, ".mcp.json"), "utf8")).mcpServers;
    assert.deepEqual(servers().obanto.args, [cli, "mcp"]);
    const local = openLocal(workspace);
    call(local.workspace, owner, "apply", { blueprint: preset("booking") });
    call(local.workspace, owner, "create", { collection: "sessions", data: { title: "藍染め", startsAt: "2099-01-01", capacity: 5, price: 3000 } });
    local.close();
    writeFileSync(join(folder, "a.txt"), "kept");
    const sent = JSON.parse((await obanto("upload", join(folder, "a.txt"))).text.replace(/\(node:[\s\S]*$/, "")).file.id;

    const clash = await obanto("deploy", "--name", "mine");
    assert.match(clash.text, /already a Worker called/);
    assert.ok(!calls.some((c) => c[0] === "deploy"), "nothing of someone else is replaced");

    const first = await obanto("deploy");
    assert.equal(first.code, 0, first.text);
    assert.match(first.text, /Your workspace is online/);
    assert.ok(strays > 2, "some of it met a machine that did not know the address");
    // From here on everybody knows it.
    asked = -Infinity;
    const place = JSON.parse(readFileSync(join(workspace, ".obanto", "cloudflare", "place.json"), "utf8"));
    assert.deepEqual([place.name, place.setup, place.moving], ["my-workspace", undefined, undefined]);
    assert.ok(calls.some((c) => c.join(" ").startsWith("r2 bucket create my-workspace-files")));
    assert.ok(calls.some((c) => c.join(" ").startsWith("secret delete OBANTO_SETUP")));
    assert.ok(!existsSync(join(workspace, ".obanto", "cloudflare", "secrets.json")) && !existsSync(join(workspace, ".obanto", "moving.json")));
    assert.equal(servers().obanto.url, `${place.url}/mcp`);
    const ask = async (path: string, body?: unknown) => fetch(place.url + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${place.keys.banto}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(((await (await ask("/api/find", { collection: "sessions" })).json()) as any).records[0].title, "藍染め");
    assert.equal(await (await ask(`/files/${sent}`)).text(), "kept");
    assert.equal((await fetch(first.text.match(/http\S+\/join/)![0])).status, 200);

    const second = await obanto("deploy");
    assert.equal(second.code, 0, second.text);
    assert.match(second.text, /up to date/);
    assert.ok(!second.text.includes("obnt_"), "keys are shown once");
    assert.ok(!calls.at(-1)!.includes("--secrets-file"));
    assert.match((await obanto("rewind")).text, /Say where to/);
    assert.match((await obanto("rewind", "--to", "soon")).text, /not a moment/);
    assert.match((await obanto("deploy", "--name", "other")).text, /already on Cloudflare as/);

    const deployed = calls.filter((c) => c[0] === "deploy").length, configured = () => JSON.parse(readFileSync(join(workspace, ".obanto", "cloudflare", "wrangler.json"), "utf8"));
    assert.match((await obanto("deploy", "--domain", "localhost.")).text, /domain takes a name/);
    assert.match((await obanto("deploy", "--domain", "desk.example.com", "--temporary")).text, /needs an account/);
    // Once it is there, its data stays where it was asked for.
    assert.match(first.text, /kept in northeast Asia/);
    assert.match((await obanto("deploy", "--near", "tokyo")).text, /near takes one of wnam, .*apac-ne/);
    assert.match((await obanto("deploy", "--near", "weur")).text, /never moves/);
    assert.equal(calls.filter((c) => c[0] === "deploy").length, deployed);
    assert.deepEqual([configured().vars, configured().durable_objects.code_update_strategy], [{ OBANTO_NEAR: "apac-ne" }, { mode: "immediate" }]);
    assert.match((await obanto("deploy", "--only-domain")).text, /needs an address of your own/);
    // The address of their own answers only on the real Cloudflare. What matters here is that it is asked for, kept, and asked for again with every later version.
    await obanto("deploy", "--domain", "desk.obanto.invalid");
    for (const again of [false, true]) {
      if (again) await obanto("deploy");
      assert.deepEqual([configured().workers_dev, configured().routes], [true, [{ pattern: "desk.obanto.invalid", custom_domain: true }]]);
      assert.equal(JSON.parse(readFileSync(join(workspace, ".obanto", "cloudflare", "place.json"), "utf8")).url, "https://desk.obanto.invalid");
    }
    for (const flags of [["--only-domain"], []]) {
      await obanto("deploy", ...flags);
      assert.deepEqual([configured().workers_dev, configured().preview_urls, configured().routes.length], [false, false, 1]);
    }
  } finally {
    control.close();
    edge.close();
    await (mf as Miniflare | null)?.dispose();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("the time zone tells where the data is best kept", () => {
  const places = {
    "apac-ne": ["Asia/Tokyo", "Japan", "Asia/Seoul"], apac: ["Asia/Singapore", "Asia/Taipei", "Asia/Kolkata"], me: ["Asia/Dubai", "Asia/Jerusalem"],
    enam: ["America/New_York", "US/Eastern", "America/Chicago", "America/Sao_Paulo"], wnam: ["America/Los_Angeles", "America/Denver", "Pacific/Honolulu"],
    weur: ["Europe/Paris", "Europe/London", "Atlantic/Reykjavik"], eeur: ["Europe/Kyiv", "Europe/Helsinki"], oc: ["Australia/Sydney", "Pacific/Auckland"], afr: ["Africa/Nairobi"],
  };
  for (const [place, zones] of Object.entries(places)) for (const zone of zones) assert.equal(nearOf(zone), place, zone);
  assert.equal(nearOf("UTC"), null);
  for (const zone of Intl.supportedValuesOf("timeZone")) assert.ok(/^(UTC|Antarctica)/.test(zone) || nearOf(zone), zone);
});

test("a request that never came to the workspace is asked again, and no other", async () => {
  const said: [number, Record<string, string>, string][] = [];
  let asked = 0;
  const server = createServer((_, res) => { const [status, headers, body] = said[Math.min(asked++, said.length - 1)]!; res.writeHead(status, headers).end(body); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const html = { "Content-Type": "text/html; charset=UTF-8" }, json = { "Content-Type": "application/json" };
  const tries = async (...answers: typeof said) => { said.splice(0, said.length, ...answers); asked = 0; const { status } = await reach(url, "/api/find", { method: "POST", body: "{}" }); return [status, asked]; };
  try {
    assert.deepEqual(await tries([404, html, "nothing"], [200, json, "{}"]), [200, 2]);
    // What the workspace itself refuses, and what broke inside it, may have done something.
    for (const own of [[404, json, "{}"], [404, { ...html, "Obanto-Version": "1" }, ""], [500, html, "broke"], [503, html, ""]] as typeof said) assert.deepEqual(await tries(own), [own[0], 1]);
    said.splice(0, said.length, [404, html, "nothing"]);
    await assert.rejects(reach(url, "/health"), /There is no workspace at/);
  } finally {
    server.close();
  }
  // Whoever asks past it would meet those machines again.
  const folder = new URL("../src/cli/", import.meta.url);
  for (const file of [...readdirSync(folder).map((name) => new URL(name, folder)), new URL("../src/cli.ts", import.meta.url)])
    if (!file.pathname.endsWith("/reach.ts")) assert.doesNotMatch(readFileSync(file, "utf8"), /(?<![\w.])fetch\(/, file.pathname);
});
