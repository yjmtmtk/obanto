import { fail } from "../common/errors.ts";

/** How long to wait before asking again, in milliseconds. */
const WAITS = [500, 1000, 2000, 4000];

/**
 * Every request of the command line to a workspace far away.
 *
 * A new address on Cloudflare is not known to all of its machines at once. For about half a minute one request in twenty meets one that says there is no such
 * page, while the others have long answered. Such a request never came to the workspace, whatever it was to do there, so it is asked again. What the workspace
 * itself says is JSON or carries its version, also when it finds nothing.
 */
export async function reach(url: string, path: string, init: RequestInit = {}): Promise<Response> {
  for (const wait of [...WAITS, null]) {
    const response = await fetch(url + path, { ...init, redirect: "error" });
    if (response.status !== 404 || response.headers.has("Obanto-Version") || !response.headers.get("Content-Type")?.startsWith("text/html")) return response;
    await response.body?.cancel();
    if (wait !== null) await new Promise((next) => setTimeout(next, wait));
  }
  return fail("not_found", `There is no workspace at ${url}`, "A new address takes up to a minute until all of Cloudflare knows it. If it is not new, look whether it is written right.");
}
