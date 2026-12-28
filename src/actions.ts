import { approverShape, asksIn, type Check, checksShape, FIELD_NAME, fieldsShape, NAME } from "./shape.ts";
import type { Action, Step } from "./types.ts";

/** Action names become MCP tool names too, so they cannot repeat the standard ones. */
const RESERVED = new Set([
  "describe", "openapi", "check", "guide", "hook_secret", "find", "get", "summarize", "free_time", "create", "update", "delete", "run", "journal", "undo",
  // Those from before 0.21.0 stay taken: whoever still calls them hears what they are called now.
  "changes", "import_status", "asks", "decide", "plan", "apply", "blueprint", "members", "reads", "erasures", "save_member", "issue_key", "revoke_key",
  "purge", "history", "restore", "prepare", "prepared", "preview", "preview_link", "release", "dump", "load", "files", "file_link", "upload", "upload_link", "uploads", "delete_file", "catch_up", "note", "messages", "retry", "help", "invite", "join", "ask", "open", "start_trial", "in_trial", "end_trial",
]);

/** Whether the actions of a blueprint are written as they may be. */
export function actions(check: Check) {
  const { bp, bad, shape, entries } = check;
  for (const [name, value] of entries("actions", bp.actions, NAME)) {
    const at = `actions.${name}`;
    if (RESERVED.has(name)) bad(at, "is the name of a standard tool");
    if (!shape(at, value, {
      label: "string", description: "string", on: "string", input: "object", require: "array", ask: "any", approver: "string", faceId: "boolean", steps: "array", answer: "object",
    }, ["steps"])) continue;
    const a = value as unknown as Action;
    approverShape(check, at, a.approver, !!a.ask || Object.values(bp.roles ?? {}).some((r) => asksIn(r?.run?.[name] ?? r?.run?.["*"])));
    if (a.ask !== undefined && a.ask !== true && typeof a.ask !== "string") bad(`${at}.ask`, "must be true or an expression");
    if (a.on !== undefined && !bp.collections[a.on]) bad(`${at}.on`, `there is no collection "${a.on}"`);
    if (a.input) fieldsShape(check, `${at}.input`, a.input, "input");
    checksShape(check, `${at}.require`, a.require);
    a.steps.forEach((step, i) => stepShape(check, `${at}.steps[${i}]`, a, step));
  }
}

function stepShape({ bp, bad, shape }: Check, path: string, a: Action, step: unknown) {
  if (!shape(path, step, {
    if: "string", each: "any", set: "object", create: "string", unless: "string", as: "string", update: "string",
    delete: "any", where: "string", find: "string", sort: "string", message: "string",
    tell: "string", title: "string", text: "string", list: "object", once: "string", hidden: "boolean",
  })) return;
  const s = step as Step;
  if (s.each !== undefined && typeof s.each !== "string") {
    if (!shape(`${path}.each`, s.each, { from: "string", where: "string", sort: "string" }, ["from"])) return;
    if (!bp.collections[s.each.from]) return bad(`${path}.each.from`, `there is no collection "${s.each.from}"`);
  }
  if (s.tell !== undefined) {
    for (const key of ["set", "create", "unless", "as", "update", "delete", "where", "find", "sort", "message"] as const)
      if (s[key] !== undefined) bad(`${path}.${key}`, "does not go with tell. Write another step");
    if (!s.title) bad(`${path}.title`, "is required with tell");
    if (!s.tell) bad(`${path}.tell`, 'is the id of a member, a role, or an expression that gives the id, such as "=staff.account"');
    if (s.list !== undefined && shape(`${path}.list`, s.list, { from: "string", where: "string", line: "string", sort: "string" }, ["from", "where", "line"]) && !bp.collections[s.list.from])
      bad(`${path}.list.from`, `there is no collection "${s.list.from}"`);
    return;
  }
  for (const key of ["title", "text", "list", "once", "hidden"] as const) if (s[key] !== undefined) bad(`${path}.${key}`, "goes with tell");
  const targets = [s.create, s.find, s.update, typeof s.delete === "string" ? s.delete : undefined];
  if ([s.create, s.find, s.update, s.delete].filter((v) => v !== undefined).length > 1)
    bad(path, "a step has only one of create, find, update and delete");
  for (const t of targets)
    if (t !== undefined && !bp.collections[t]) bad(path, `there is no collection "${t}"`);
  const other = s.update !== undefined || s.find !== undefined || typeof s.delete === "string";
  if (other !== (s.where !== undefined)) bad(`${path}.where`, "is required when, and only when, a step finds, updates or deletes in another collection");
  if (!other && s.create === undefined && !a.on) bad(path, "the action needs on to change its own record");
  if (s.create === undefined && !s.find && !s.update && !s.delete && !s.set) bad(path, "this step does nothing");
  if (s.delete !== undefined && (s.set || (s.delete !== true && typeof s.delete !== "string")))
    bad(path, "delete is true or a collection name, and cannot be combined with set");
  if (s.unless !== undefined && s.create === undefined) bad(`${path}.unless`, "goes with create");
  if (s.find !== undefined && (s.set || s.each || !s.as)) bad(path, "find takes where, as, sort and message, without set and each");
  for (const key of ["message", "sort"] as const) if (s[key] !== undefined && s.find === undefined) bad(`${path}.${key}`, "goes with find");
  if (s.as !== undefined && ((s.create === undefined && s.find === undefined) || s.each || !FIELD_NAME.test(s.as)))
    bad(`${path}.as`, "as names the record of a create or find without each");
}
