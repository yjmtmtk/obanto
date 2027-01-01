/**
 * What is true of an operation besides what it does. Every one of Obanto's own is here, or ops.ts does not compile, so nothing of it can be forgotten:
 * - get: may also be asked with GET, because it changes nothing and shows no secret.
 * - outside: an app made elsewhere may use it. How the workspace works, its people and its keys are not for it, whoever signed in.
 * - as: the owner and banto can also do it as another member would, to check a role: look, and try what writes.
 * - copy: works in the copy for a trial. Keys and ways in are those of the real workspace, and so are files and what leaves it.
 * - figures: answers with what scheduled work that is late may still change.
 * - owner: only the owner decides a request for it, since whoever does could give themselves or others any right.
 * - forGood: cannot be undone, so the device shows the person every time.
 */
interface Traits { get?: true; outside?: true; as?: true; copy: boolean; figures?: true; owner?: true; forGood?: true }
const traits = {
  guide: { copy: true },
  describe: { get: true, outside: true, as: true, copy: true },
  openapi: { get: true, outside: true, copy: true },
  find: { get: true, outside: true, as: true, figures: true, copy: true },
  get: { get: true, outside: true, as: true, figures: true, copy: true },
  summarize: { get: true, outside: true, as: true, figures: true, copy: true },
  free_time: { get: true, outside: true, as: true, copy: true },
  create: { outside: true, as: true, copy: true },
  update: { outside: true, as: true, copy: true },
  delete: { outside: true, as: true, copy: true },
  changes: { get: true, outside: true, as: true, copy: true },
  withdraw: { copy: true },
  decide: { copy: true },
  end_session: { copy: false },
  file_link: { get: true, outside: true, copy: false },
  upload_link: { copy: false },
  files: { get: true, outside: true, copy: true },
  delete_file: { forGood: true, copy: false },
  read_csv: { copy: false },
  import_csv: { copy: false },
  export_csv: { copy: false },
  history: { get: true, outside: true, as: true, copy: true },
  reads: { get: true, copy: true },
  erasures: { get: true, copy: true },
  restore: { as: true, copy: true },
  prepare: { copy: true },
  preview_link: { copy: false },
  release: { copy: true },
  catch_up: { copy: true },
  note: { copy: true },
  undo: { copy: true },
  blueprint: { get: true, copy: true },
  plan: { copy: true },
  apply: { owner: true, copy: true },
  start_trial: { copy: false },
  in_trial: { copy: false },
  end_trial: { copy: false },
  members: { get: true, copy: true },
  messages: { get: true, copy: true },
  retry: { copy: false },
  hook_secret: { copy: false },
  purge: { forGood: true, copy: true },
  save_member: { owner: true, copy: true },
  invite: { owner: true, forGood: true, copy: false },
  issue_key: { owner: true, forGood: true, copy: false },
  revoke_key: { owner: true, copy: false },
  dump: { copy: false },
  load: { copy: false },
} as const satisfies Record<string, Traits>;

export type Name = keyof typeof traits;
/** The operations of which this is true. */
export const those = (trait: Exclude<keyof Traits, "copy"> | "realOnly"): ReadonlySet<string> =>
  new Set(Object.entries(traits as Record<string, Traits>).filter(([, t]) => (trait === "realOnly" ? !t.copy : t[trait])).map(([name]) => name));

/** Until 0.21.0, and what might be one some day. */
const OTHERS = ["check", "run", "journal", "import_status", "asks", "prepared", "preview", "upload", "uploads", "help", "join", "ask", "open"];
/** Names of actions become names of tools too, so they cannot repeat these. */
export const TAKEN: ReadonlySet<string> = new Set([...Object.keys(traits), ...OTHERS]);
