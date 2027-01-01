import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { device } from "./helpers.ts";
import { B } from "./persons.ts";
import { bundled } from "./worker.ts";

test("people as records on workerd, over HTTP, from the invitation to the last day", async () => {
  const mf = new Miniflare(convertV4MiniflareOptions({ ...(await bundled(fileURLToPath(new URL("../src/hosts/cloudflare.ts", import.meta.url)))), compatibilityDate: "2026-12-01", compatibilityFlags: ["nodejs_compat"], durableObjects: { WORKSPACE: { className: "ObantoWorkspace", useSQLite: true } }, r2Buckets: ["FILES"], bindings: { OBANTO_SETUP: "0123456789abcdef-setup" } }));
  try {
    const url = "http://workspace.example";
    const post = async (op: string, body: unknown, key?: string) => { const res = await mf.dispatchFetch(`${url}/api/${op}`, { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) }); return { status: res.status, body: (await res.json()) as any }; };
    const at = async (path: string, body: unknown) => (await (await mf.dispatchFetch(url + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json()) as any;
    const ok = (r: any) => (assert.ok([200, 202].includes(r.status), JSON.stringify(r.body)), r.body);
    const keys = ok(await post("open", {}, "0123456789abcdef-setup")); ok(await post("apply", { blueprint: B }, keys.owner));
    const make = async (c: string, data: any, k: string) => ok(await post("create", { collection: c, data }, k)).record.id;
    const d = await make("depts", { name: "Sales" }, keys.owner), h = await make("staff", { name: "Aoi", dept: d, rank: "head" }, keys.owner); ok(await post("update", { collection: "depts", id: d, data: { head: h } }, keys.owner));
    const hk = ok(await post("issue_key", { member: h, gives: { [h]: ["head"] } }, keys.owner)).key;
    // The owner's phone, so that the workspace is in use.
    const phone = device(url), inv = keys.join.split("#")[1]; await at("/join", { key: inv, passkey: phone.create((await at("/join", { key: inv })).challenge) });
    const today = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10), t = await make("staff", { name: "Mio", dept: d, rank: "temp", until: today }, hk);
    const code = ok(await post("invite", { member: t, gives: { [t]: ["temp"] } }, hk)); assert.ok(code.code, JSON.stringify(code)); assert.match(code.text, /This is Aoi at Co/); assert.equal(code.name, "Mio");
    const tk = ok(await post("issue_key", { member: t, gives: { [t]: ["temp"] } }, keys.owner)).key; assert.equal(ok(await post("describe", {}, tk)).you.name, "Mio");
    assert.ok(ok(await post("update", { collection: "staff", id: t, data: { rank: "books" } }, hk)).change); assert.equal(ok(await post("get", { collection: "staff", id: t }, keys.owner)).record.rank, "temp");
    // Aoi's own phone: a link from the owner, then a claim of Mio's decided on it.
    const link = ok(await post("invite", { member: h, device: true, gives: { [h]: ["head"] } }, keys.owner)).url.split("#")[1], mine = device(url); const joined = await at("/join", { key: link, passkey: mine.create((await at("/join", { key: link })).challenge) }); assert.ok(!joined.error, JSON.stringify(joined));
    const claim = await make("claims", { sum: 7 }, tk), ask = ok(await post("approve_claim", { id: claim }, tk)).change; assert.ok(ask);
    const done = await at(`/ask/${ask}`, { answer: "approve", passkey: mine.get((await at(`/ask/${ask}`, {})).challenges.approve) }); assert.equal(done.state, "done", JSON.stringify(done));
    assert.equal(ok(await post("get", { collection: "claims", id: claim }, tk)).record.ok, true);
    ok(await post("update", { collection: "staff", id: t, data: { until: "2026-01-01" } }, hk)); assert.equal((await post("describe", {}, tk)).status, 401);
  } finally { await mf.dispose(); }
});
