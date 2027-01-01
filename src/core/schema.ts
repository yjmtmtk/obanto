import { CHANGE_INDEXES } from "./changes.ts";
import { closedUntil, column, compile, holdsSeveral, inData, keptOf, scope, table, totalsOf, valuesOf } from "../sql/expr.ts";
import { indexesFor } from "./links.ts";
import { grantOf } from "../blueprint/rights.ts";
import { keyIn, MARK, marked, prepareSearch } from "../sql/search.ts";
import { fail } from "../common/errors.ts";
import { type Db, Params, type SqlRow } from "../sql/sql.ts";
import { createTables } from "../sql/tables.ts";
import { createTotals } from "../sql/totals.ts";
import { type Blueprint, type Data, isSystemField, type Row } from "../common/types.ts";

/**
 * What is said of a table of the workspace's own.
 *
 * - words: whether it keeps words of records besides the records themselves. A number says that it does, and that purge clears it, in this order. Otherwise why nothing of a record gets there.
 * - moves: whether it goes along when the workspace moves. "last" are those with which the new place would no longer be the empty one it is (arrival.ts). Otherwise why it stays.
 * - back: what becomes of it when the whole database goes back to an earlier moment (rewind.ts).
 * - former: columns it had once. A workspace from then may still have them, nothing reads them, and rowFor() leaves them behind.
 * - order: the columns that put its rows in order, where it has no rowid.
 */
interface Table { words: number | string; moves: "last" | "along" | { stays: string }; back: string; order?: string; former?: string[]; sql: string }
/** Access goes by these. An old copy of them would let in who was shut out, and shut out who came since. */
const AS_IT_IS = "stays as it is now";
/**
 * Every table of the workspace's own. A new one is an entry here and nothing else. Until 0.35.0 there were also shortcuts and shortcut_versions. Where they
 * are, they stay as they were, so that going back finds them. Nothing reads them now.
 */
export const TABLES: Record<string, Table> = {
  meta: { words: "settings", moves: "last", back: "goes back, but for SETTINGS", sql: `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)` },
  blueprints: { words: "the blueprint", moves: "last", back: "goes back, as a revision of its own", sql: `CREATE TABLE IF NOT EXISTS blueprints (
  rev INTEGER PRIMARY KEY, at TEXT NOT NULL, by TEXT NOT NULL, reason TEXT, body TEXT NOT NULL
)` },
  // Until 0.60 people had roles with an end, and brought in others.
  members: { words: "people", moves: "last", back: AS_IT_IS, former: ["terms", "turns_at", "invited_by"], sql: `CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, lang TEXT, roles TEXT
)` },
  keys: { words: "keys", moves: "last", back: AS_IT_IS, sql: `CREATE TABLE IF NOT EXISTS keys (
  id TEXT PRIMARY KEY, member TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, label TEXT, scope TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT, used_by TEXT, again_at TEXT, made_by TEXT
)` },
  passkeys: { words: "devices", moves: "last", back: AS_IT_IS, sql: `CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY, member TEXT NOT NULL, public_key TEXT NOT NULL, site TEXT NOT NULL, label TEXT, created_at TEXT NOT NULL
)` },
  journal: { words: 3, moves: "along", back: "goes back, but its numbers go on", sql: `CREATE TABLE IF NOT EXISTS journal (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, tx TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
  approver TEXT, op TEXT NOT NULL, collection TEXT, record TEXT, version INTEGER,
  before TEXT, after TEXT, reason TEXT, agent INTEGER, proof TEXT, via TEXT, work TEXT, undoes TEXT, said TEXT
);
CREATE INDEX IF NOT EXISTS journal_tx ON journal(tx);
CREATE INDEX IF NOT EXISTS journal_record ON journal(collection, record, seq)` },
  opened: { words: 5, moves: "along", back: "goes back with the journal", sql: `CREATE TABLE IF NOT EXISTS opened (
  tx TEXT NOT NULL, collection TEXT NOT NULL, record TEXT NOT NULL, data TEXT NOT NULL, kept TEXT NOT NULL,
  PRIMARY KEY (tx, collection, record)
)` },
  stacks: { words: "ids and times. The files it lists hold words, and are cleared together with former", moves: "along", back: "goes back, but files written since wait to be cleared, and rewritten ones stay so", sql: `CREATE TABLE IF NOT EXISTS stacks (
  id TEXT PRIMARY KEY, file TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, since TEXT NOT NULL, until TEXT NOT NULL, count INTEGER NOT NULL,
  hash TEXT NOT NULL, back TEXT, renames TEXT NOT NULL DEFAULT '[]', erase TEXT NOT NULL DEFAULT '[]',
  collections TEXT NOT NULL, actors TEXT NOT NULL, undoes TEXT NOT NULL, marks TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stacks_last ON stacks(last);
CREATE INDEX IF NOT EXISTS stacks_erase ON stacks(id) WHERE erase != '[]'` },
  cold: { words: "ids, times and the smallest and largest values. A record that is erased was brought back before, and its file is written anew", moves: "along", back: "like stacks", sql: `CREATE TABLE IF NOT EXISTS cold (
  id TEXT PRIMARY KEY, file TEXT NOT NULL, collection TEXT NOT NULL, at TEXT NOT NULL, count INTEGER NOT NULL, hash TEXT NOT NULL, ranges TEXT NOT NULL,
  renames TEXT NOT NULL DEFAULT '[]', out TEXT NOT NULL DEFAULT '[]', erase TEXT NOT NULL DEFAULT '[]', back TEXT, marks TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cold_collection ON cold(back, collection);
CREATE INDEX IF NOT EXISTS cold_erase ON cold(id) WHERE erase != '[]'` },
  carried: { words: "ids and numbers", moves: "along", back: "goes back with the records", sql: `CREATE TABLE IF NOT EXISTS carried (total TEXT NOT NULL, id TEXT NOT NULL, part INTEGER NOT NULL, value NOT NULL, PRIMARY KEY (total, id, part))` },
  former: { words: 4, moves: "along", back: "goes back with the journal", sql: `CREATE TABLE IF NOT EXISTS former (
  seq INTEGER NOT NULL, collection TEXT NOT NULL, record TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, left INTEGER NOT NULL, at TEXT NOT NULL, before TEXT NOT NULL,
  PRIMARY KEY (seq, field)
);
CREATE INDEX IF NOT EXISTS former_value ON former(collection, field, value, seq);
CREATE INDEX IF NOT EXISTS former_record ON former(collection, record)` },
  marks: { words: "places in the history that Cloudflare keeps", moves: { stays: "they name places in the history of this one database" }, back: "goes back", sql: `CREATE TABLE IF NOT EXISTS marks (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, mark TEXT NOT NULL)` },
  changes: { words: 1, moves: "along", back: "goes back; what waited is withdrawn, what was planned for since is prepared again, and an import goes on", sql: `CREATE TABLE IF NOT EXISTS changes (
  n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, former TEXT, tx TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
  at TEXT NOT NULL, updated_at TEXT NOT NULL, actor TEXT NOT NULL, name TEXT, steps TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 0, asker TEXT, asked_at TEXT, reason TEXT, subject TEXT, why TEXT, named TEXT, shown TEXT, basis TEXT,
  decided_by TEXT, decided_at TEXT, proof TEXT, note TEXT, ended TEXT,
  due TEXT, work TEXT, other TEXT, result TEXT, error TEXT, say TEXT, finished_at TEXT
)` },
  requests: { words: 6, moves: { stays: "a call that is sent again goes to the same address, where its answer is" }, back: "goes back with what it is about", sql: `CREATE TABLE IF NOT EXISTS requests (
  actor TEXT NOT NULL, id TEXT NOT NULL, hash TEXT NOT NULL, response TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (actor, id)
)` },
  files: { words: 10, moves: "along", back: "goes back, but for what the store has or no longer has", sql: `CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
  by TEXT NOT NULL, at TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, used INTEGER, store TEXT,
  free_at TEXT, due_at TEXT, gone_at TEXT
)` },
  uploads: { words: "files on their way, before any record has them", moves: { stays: "the store goes on with them for the key they were begun with" }, back: "goes back; the store refuses what is no longer there", sql: `CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL,
  part_size INTEGER NOT NULL, token TEXT NOT NULL, store TEXT NOT NULL, kind TEXT NOT NULL, mark TEXT NOT NULL
)` },
  upload_parts: { words: "the same", moves: { stays: "like uploads" }, back: "the same", sql: `CREATE TABLE IF NOT EXISTS upload_parts (upload TEXT NOT NULL, n INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (upload, n))` },
  links: { words: "ids, removed with the record", moves: "along", back: "goes back", sql: `CREATE TABLE IF NOT EXISTS links (
  collection TEXT NOT NULL, record TEXT NOT NULL, field TEXT NOT NULL, file TEXT NOT NULL,
  PRIMARY KEY (collection, record, field, file)
);
CREATE INDEX IF NOT EXISTS links_file ON links(file)` },
  file_uses: { words: "ids, removed with the record", moves: "along", back: "goes back", sql: `CREATE TABLE IF NOT EXISTS file_uses (
  file TEXT NOT NULL, collection TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY (file, collection, record)
);
CREATE INDEX IF NOT EXISTS file_uses_record ON file_uses(collection, record)` },
  outbox: { words: 2, moves: { stays: "what waits is sent from here. Sent from both, it would arrive twice" }, back: "goes back; what waited is not sent", sql: `CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, hook TEXT NOT NULL, url TEXT NOT NULL, body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL, state TEXT NOT NULL, error TEXT, record TEXT
);
CREATE INDEX IF NOT EXISTS outbox_due ON outbox(state, next_at)` },
  jobs: { words: "times, and messages of rules", moves: { stays: "planned anew from the blueprint" }, back: "planned anew", sql: `CREATE TABLE IF NOT EXISTS jobs (
  name TEXT PRIMARY KEY, next_at TEXT NOT NULL, error TEXT, due TEXT, after TEXT, last_at TEXT, schedule TEXT, own_at TEXT, tally TEXT
)` },
  inbox: { words: 9, moves: { stays: "what came in is dealt with where it came in. A notice that a service sends again to the new address is a new one there" }, back: "goes back; what waited is not dealt with again", sql: `CREATE TABLE IF NOT EXISTS inbox (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, at TEXT NOT NULL, body TEXT, state TEXT NOT NULL, error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT
);
CREATE INDEX IF NOT EXISTS inbox_due ON inbox(next_at) WHERE next_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbox_at ON inbox(at)` },
  proofs: { words: "signatures and ids", moves: { stays: "like inbox" }, back: AS_IT_IS, sql: `CREATE TABLE IF NOT EXISTS proofs (id TEXT PRIMARY KEY, notice TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS proofs_at ON proofs(at)` },
  notices: { words: 8, moves: "along", back: "the same", sql: `CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, member TEXT NOT NULL, title TEXT, text TEXT, hidden INTEGER NOT NULL DEFAULT 0,
  once TEXT, records TEXT, state TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS notices_once ON notices(member, once) WHERE once IS NOT NULL;
CREATE INDEX IF NOT EXISTS notices_member ON notices(member, at);
CREATE INDEX IF NOT EXISTS notices_kept ON notices(at) WHERE title IS NOT NULL` },
  devices: { words: "phones", moves: { stays: "a phone takes notices from one address only, and is asked again at the new one" }, back: AS_IT_IS, sql: `CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, member TEXT NOT NULL, passkey TEXT NOT NULL, label TEXT NOT NULL, at TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS devices_member ON devices(member)` },
  offsets: { words: "clocks", moves: { stays: "worked out anew" }, back: "the same at any time", sql: `CREATE TABLE IF NOT EXISTS offsets (zone TEXT NOT NULL, since TEXT NOT NULL, local TEXT NOT NULL, minutes INTEGER NOT NULL, PRIMARY KEY (zone, since)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS offsets_local ON offsets(zone, local, minutes)` },
  rates: { words: "counts", moves: { stays: "they count for a day at most" }, back: "goes back", sql: `CREATE TABLE IF NOT EXISTS rates (key TEXT PRIMARY KEY, since INTEGER NOT NULL, count INTEGER NOT NULL)` },
  reads: { words: "ids and times. Who read a record that is gone stays known", moves: "along", back: "goes back", order: "collection, record, member, day", sql: `CREATE TABLE IF NOT EXISTS reads (
  collection TEXT NOT NULL, record TEXT NOT NULL, member TEXT NOT NULL, day TEXT NOT NULL, at TEXT NOT NULL, agent INTEGER NOT NULL, via TEXT,
  PRIMARY KEY (collection, record, member, day)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS reads_day ON reads(collection, day, member)` },
  read_days: { words: "counts", moves: "along", back: "the same", order: "collection, day, member, agent", sql: `CREATE TABLE IF NOT EXISTS read_days (
  collection TEXT NOT NULL, day TEXT NOT NULL, member TEXT NOT NULL, agent INTEGER NOT NULL, records INTEGER NOT NULL DEFAULT 0, stopped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection, day, member, agent)
) WITHOUT ROWID` },
  erasures: { words: "ids and times", moves: "along", back: "goes back, and what was erased since is erased again", order: "collection, record", sql: `CREATE TABLE IF NOT EXISTS erasures (
  collection TEXT NOT NULL, record TEXT NOT NULL, since TEXT NOT NULL, done INTEGER, PRIMARY KEY (collection, record)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS erasures_waiting ON erasures(collection, since) WHERE done IS NULL` },
  sessions: { words: "times", moves: { stays: "everyone shows their device once at the new address" }, back: "emptied, so everyone shows their device again", sql: `CREATE TABLE IF NOT EXISTS sessions (connection TEXT PRIMARY KEY, member TEXT NOT NULL, proven_at TEXT NOT NULL, answered_at TEXT NOT NULL)` },
  notes: { words: 7, moves: "along", back: "goes back", sql: `CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, via TEXT, text TEXT,
  collection TEXT, record TEXT, done_at TEXT, holder TEXT, holder_name TEXT, held_until TEXT
);
CREATE INDEX IF NOT EXISTS notes_open ON notes(held_until) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS notes_record ON notes(collection, record)` },
  touched: { words: "ids, while a copy for a trial is made", moves: { stays: "only while a copy for a trial is made" }, back: "emptied, and a copy for a trial that was being made begins anew", sql: `CREATE TABLE IF NOT EXISTS touched (n INTEGER PRIMARY KEY AUTOINCREMENT, collection TEXT NOT NULL, id TEXT NOT NULL)` },
  arriving: { words: "settings, people and the blueprint, only while a workspace moves in", moves: { stays: "only while a workspace moves in" }, back: "goes back; what never came to its end is cleared away", sql: `CREATE TABLE IF NOT EXISTS arriving (n INTEGER PRIMARY KEY, part INTEGER NOT NULL, name TEXT NOT NULL, row TEXT NOT NULL)` },
  seen: { words: "how far someone read", moves: { stays: "whoever works there reads from the beginning of what moved" }, back: "goes back", sql: `CREATE TABLE IF NOT EXISTS seen (work TEXT PRIMARY KEY, connection TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL)` },
  oauth: { words: "sign-ins", moves: { stays: "a sign-in belongs to the address where it began" }, back: AS_IT_IS, sql: `CREATE TABLE IF NOT EXISTS oauth (id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, expires_at TEXT NOT NULL)` },
};
const named = (fits: (t: Table) => boolean): string[] => Object.keys(TABLES).filter((name) => fits(TABLES[name]!));
export const COPIES = named((t) => typeof t.words === "number").sort((a, b) => Number(TABLES[a]!.words) - Number(TABLES[b]!.words));
/** What goes along, and what of it waits until the end. */
export const SYSTEM_TABLES = named((t) => typeof t.moves === "string");
export const LAST = named((t) => t.moves === "last");
export const ACCESS = named((t) => t.back === AS_IT_IS);

/** A row of such a table as it goes to another place, which may never have had the columns from before. Whatever takes rows out of one and puts them into another asks this. */
export function rowFor<T extends Record<string, unknown>>(name: string, row: T): T {
  const { former } = TABLES[name]!;
  return former ? (Object.fromEntries(Object.entries(row).filter(([column]) => !former.includes(column))) as T) : row;
}

/** Until 0.20.0 requests, prepared changes and imports had a table each. Versions 0.21 to 0.60 bring them together when they open a workspace. */
export const tooOld = () => fail("refused", "This workspace was last used with a version of Obanto before 0.21", "Use it once with version 0.60.2, then with this one: obanto upgrade --to 0.60.2");

export function createSystem(db: Db) {
  if (db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('asks', 'prepared', 'imports')").length) tooOld();
  db.tx(() => {
    for (const { sql } of Object.values(TABLES)) for (const statement of sql.split(";\n")) db.all(statement);
    for (const [name, column, type] of [["files", "used", "INTEGER"], ["files", "store", "TEXT"], ["files", "free_at", "TEXT"], ["files", "due_at", "TEXT"], ["files", "gone_at", "TEXT"], ["journal", "agent", "INTEGER"], ["journal", "proof", "TEXT"], ["journal", "via", "TEXT"], ["journal", "work", "TEXT"], ["members", "lang", "TEXT"], ["members", "roles", "TEXT"], ["keys", "used_by", "TEXT"], ["keys", "again_at", "TEXT"], ["keys", "made_by", "TEXT"], ["jobs", "due", "TEXT"], ["jobs", "after", "TEXT"], ["jobs", "last_at", "TEXT"], ["jobs", "schedule", "TEXT"], ["jobs", "own_at", "TEXT"], ["jobs", "tally", "TEXT"], ["outbox", "record", "TEXT"], ["notices", "tx", "TEXT"], ["journal", "undoes", "TEXT"], ["journal", "said", "TEXT"]] as const)
      if (!db.all("SELECT 1 FROM pragma_table_info(?) WHERE name = ?", name, column).length) db.all(`ALTER TABLE ${name} ADD COLUMN ${column} ${type}`);
    // An earlier version knows only role. Where it gave somebody another one, that is the only one they have.
    db.all("UPDATE members SET roles = NULL WHERE roles IS NOT NULL AND roles->>0 IS NOT role");
    // After the columns they need. These serve what runs all the time: looking for work, and the journal of one collection.
    for (const index of [
      ...CHANGE_INDEXES,
      // Only the first row of an undo has it, so everyday changes write nothing here.
      "journal_undoes ON journal(undoes) WHERE undoes IS NOT NULL",
      "notices_tx ON notices(tx) WHERE title IS NOT NULL",
      "journal_collection ON journal(collection)",
      "journal_actor ON journal(actor)",
      "files_due ON files(due_at) WHERE gone = 0 AND due_at IS NOT NULL",
      "files_gone ON files(id) WHERE gone = 1",
    ]) db.all(`CREATE INDEX IF NOT EXISTS ${index}`);
  });
}

/**
 * The columns a rollup reads from the child table. With all of them in one index, SQLite counts without opening the rows.
 */
function summaries(bp: Blueprint) {
  const found = new Map<string, { from: string; via: string; columns: string[] }>();
  for (const [name, collection] of Object.entries(bp.collections))
    for (const [field, def] of Object.entries(collection.fields)) {
      if (def.type !== "rollup" || holdsSeveral(bp.collections[def.from]!.fields[def.via])) continue;
      // A sum or a number that is kept needs no counting. Of the largest the next one is looked for when it goes.
      const kept = keptOf(bp).has(`${name}.${field}`);
      if (kept && (def.op === "sum" || def.op === "count")) continue;
      const s = scope({ blueprint: bp, params: new Params(), now: new Date(0), row: { collection: name, alias: "r" } });
      const sql = compile(field, kept ? { ...s, totals: (at, total) => (at === name && total === field ? null : totalsOf(at)) } : s);
      const child = "t1";
      const used = [...sql.matchAll(new RegExp(`json_extract\\(${child}\\.data,'\\$\\.(\\w+)'\\)|\\b${child}\\.(?:"f:([\\w~]+)"|(\\w+))`, "g"))];
      const columns = [...new Set(used.map((m) => m[3] ?? (m[2] ? `"f:${m[2]}"` : inData("", m[1]!))))]
        .filter((c) => c !== "data" && c !== "kept" && c !== "deleted_at" && c !== column(bp, def.from, "", def.via))
        .sort();
      found.set([def.from, def.via, ...columns].join(), { from: def.from, via: def.via, columns });
    }
  return [...found.values()];
}

/**
 * A field with several values cannot have an index, so its values get a table of their own. Triggers keep it in step whatever writes the record.
 * Deleted records are not in it.
 */
function createValues(db: Db, bp: Blueprint) {
  const wanted = new Set(Object.entries(bp.collections).flatMap(([name, { fields }]) => Object.keys(fields).filter((f) => holdsSeveral(fields[f])).map((f) => valuesOf(bp, name, f).slice(1, -1))));
  const there = db.all("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'm:%'");
  const known = new Set(there.filter((r) => r.type === "table").map((r) => String(r.name)));
  const written = new Map(there.map((r) => [r.name, r.sql]));
  // First, because a new name may differ from one that goes only in what SQLite does not tell apart.
  for (const name of known) {
    if (wanted.has(name)) continue;
    for (const suffix of ["new", "changed", "gone"]) db.all(`DROP TRIGGER IF EXISTS "${name}:${suffix}"`);
    db.all(`DROP TABLE "${name}"`);
  }
  for (const [name, { fields }] of Object.entries(bp.collections))
    for (const [field, def] of Object.entries(fields)) {
      if (!holdsSeveral(def)) continue;
      const target = valuesOf(bp, name, field);
      const plain = target.slice(1, -1);
      const at = (row: string) => `json_each(${row}.data,'$.${field}')`;
      const add = `INSERT OR IGNORE INTO ${target}(value,id) SELECT j.value, new.id FROM ${at("new")} j WHERE new.deleted_at IS NULL AND j.value IS NOT NULL;`;
      const drop = `DELETE FROM ${target} WHERE id = old.id AND value IN (SELECT j.value FROM ${at("old")} j);`;
      if (!known.has(plain)) {
        db.all(`CREATE TABLE ${target} (value, id TEXT NOT NULL, PRIMARY KEY (value, id)) WITHOUT ROWID`);
        db.all(`INSERT INTO ${target}(value,id) SELECT DISTINCT j.value, r.id FROM ${table(name)} r, ${at("r")} j WHERE r.deleted_at IS NULL AND j.value IS NOT NULL ORDER BY 1, 2`);
      }
      const trigger = (suffix: string, when: string, body: string) => {
        const sql = `CREATE TRIGGER "${plain}:${suffix}" AFTER ${when} BEGIN ${body} END`;
        if (written.get(`${plain}:${suffix}`) === sql) return;
        // An earlier version wrote it differently.
        db.all(`DROP TRIGGER IF EXISTS "${plain}:${suffix}"`);
        db.all(sql);
      };
      trigger("new", `INSERT ON ${table(name)} WHEN json_extract(new.data,'$.${field}') IS NOT NULL`, add);
      // One trigger, because SQLite does not say in which order several would run.
      trigger("changed", `UPDATE ON ${table(name)} WHEN (old.deleted_at IS NULL) != (new.deleted_at IS NULL) OR json_extract(old.data,'$.${field}') IS NOT json_extract(new.data,'$.${field}')`, `${drop} ${add}`);
      trigger("gone", `DELETE ON ${table(name)}`, drop);
    }
}

const was = (field: string) => `json_extract(before,'$.${field}')`;
/** The entries of the journal in which a record got another value here. */
const renamed = (collection: string, field: string) => `collection = '${collection}' AND ${was(field)} IS NOT json_extract(after,'$.${field}')`;
/** The fields by whose earlier values a record is still found: what only one record can have, where visitors may read. Addresses of pages go by these. */
export const namesOf = (bp: Blueprint) => Object.entries(bp.collections).flatMap(([collection, { fields }]) => grantOf(bp.roles?.public, collection, "read")
  ? Object.entries(fields).filter(([, f]) => f.type === "text" && f.unique).map(([field]) => ({ collection, field })) : []);
/** Which records had a value before, the last one first. Whoever moves rows of the journal to the archive leaves these behind in former, so both are asked. */
export const formerly = (collection: string, field: string) => [
  `SELECT record FROM journal WHERE ${renamed(collection, field)} AND ${was(field)} = ? ORDER BY seq DESC LIMIT 20`,
  `SELECT record FROM former WHERE collection = '${collection}' AND field = '${field}' AND value = ? AND left ORDER BY seq DESC LIMIT 20`,
];
/** What a record was like while it had a value, the last state first. */
export const stagesOf = (field: string) => [
  `SELECT at, before FROM journal WHERE collection = ? AND record = ? AND ${was(field)} = ? ORDER BY seq DESC LIMIT 50`,
  `SELECT at, before FROM former WHERE collection = ? AND record = ? AND field = '${field}' AND value = ? ORDER BY seq DESC LIMIT 50`,
];

/**
 * Makes a table for each collection, and indexes for references, unique fields and sorting.
 * The table of a collection removed from the blueprint stays. Put it back and the records are back.
 */
export function createCollections(db: Db, bp: Blueprint) {
  createTables(db, bp);
  const trusted = marked(db);
  /** Every index there should be, under names SQLite tells apart. */
  const wanted = new Map<string, { name: string; target: string; keys: string[]; sql: string }>();
  const rollups = summaries(bp);
  const index = (name: string, target: string, keys: string[], only = "") => {
    const what = ` ON ${target}(${keys.join(",")})${only && ` WHERE ${only}`}`;
    let own = name;
    for (let n = 2; wanted.has(own.toLowerCase()); n++) {
      if (wanted.get(own.toLowerCase())!.sql.endsWith(`"${what}`)) return;
      own = `${name}~${n}`;
    }
    wanted.set(own.toLowerCase(), { name: own, target: target + only, keys, sql: `CREATE INDEX "${own}"${what}` });
  };
  /** Columns in the order find sorts by. It puts the id last, so that every order is certain. */
  const ordered = (name: string, keys: string[]) => {
    const names = keys.map((k) => k.replace(/^-/, ""));
    return [...keys, ...(names.includes("id") ? [] : [`${keys.at(-1)?.startsWith("-") ? "-" : ""}id`])].map((k) => column(bp, name, "", k.replace(/^-/, "")) + (k.startsWith("-") ? " DESC" : ""));
  };
  for (const [name, collection] of Object.entries(bp.collections)) {
    const target = table(name);
    index(`i_${name}__recent`, target, ["created_at DESC", "id DESC"]);
    const at = (field: string) => column(bp, name, "", field);
    const stored = (key: string) => !["rollup", "formula"].includes(collection.fields[key]?.type ?? (isSystemField(key) ? "text" : "formula"));
    // The usual order of a list, so that the first page does not read everything.
    const keys = (collection.sort ?? "-createdAt").split(",").map((k) => k.trim()).filter(Boolean);
    const usual = keys.length && keys.every((k) => stored(k.replace(/^-/, ""))) ? ordered(name, keys) : [];
    if (usual.length && collection.sort) index(`i_${name}__sort`, target, usual);
    for (const [field, def] of Object.entries(collection.fields))
      if (def.unique) index(`i_${name}_${field}`, target, [at(field)]);
      // Many records share one of these. In the usual order behind it, a page of them is found without sorting them all.
      else if ((def.type === "ref" || def.type === "select" || def.type === "member") && !def.multiple)
        index(`i_${name}_${field}__by_${keys.join("_").replace(/\W/g, "d")}`, target, [at(field), ...usual]);
    for (const field of collection.similar ?? []) index(`i_${name}__like_${field}`, target, [keyIn("", field)]);
    collection.index?.forEach((set) => index(`i_${name}_x_${set.join("_").replace(/\W/g, "d")}`, target, ordered(name, set)));
    collection.noOverlap?.forEach(({ by = [], from, to, max, amount }) => max === undefined
      ? index(`i_${name}_o_${[...by, from].join("_")}`, target, [...by, from].map(at))
      // Any number of them may have begun long ago, but few end after a day to come.
      : index(`i_${name}_m_${[...by, to, from, ...(amount ? [amount] : [])].join("_")}`, target, [...by, to, from, ...(amount ? [amount] : [])].map(at)));
    collection.unique?.map((u) => (Array.isArray(u) ? u : u.fields)).forEach((set) => index(`i_${name}_u_${set.join("_")}`, target, set.map(at)));
  }
  for (const { collection, keys } of indexesFor(bp)) index(`i_${collection}_x_${keys.join("_").replace(/\W/g, "d")}`, table(collection), ordered(collection, keys));
  // By now every table is there.
  for (const { closed } of Object.values(bp.collections).flatMap((c) => c.noOverlap ?? []))
    if (closed) index(`i_${closed.in}__until_${closed.to ?? closed.from}`, table(closed.in), [closedUntil(bp, closed)]);
  for (const { from, via, columns } of rollups) {
    const names = columns.map((c) => c.replace(/.*(?:\$\.|"f:)([\w~]+).*/, "$1"));
    index(`i_${from}__${via}_for_${names.join("_")}`, table(from), [column(bp, from, "", via), "deleted_at", ...columns]);
  }
  // Few records ever change their name, so this stays small, and it holds nothing the journal does not.
  for (const { collection, field } of namesOf(bp)) index(`i_journal__was_${collection}.${field}`, "journal", [was(field)], renamed(collection, field));
  index(MARK, "meta", ["key"], "key = ''");
  // What another one begins with is there already, in either direction. Each index is written with every record.
  const turned = (key: string) => (key.endsWith(" DESC") ? key.slice(0, -5) : `${key} DESC`);
  for (const [own, { target, keys }] of wanted)
    if ([...wanted].some(([other, w]) => other !== own && w.target === target && [keys, keys.map(turned)].some((way) => way.every((key, i) => key === w.keys[i])))) wanted.delete(own);
  // One that reads otherwise is from an earlier version, or a field has a column now. A space after a comma is no reason to make one anew.
  const plain = (sql: unknown) => String(sql).replaceAll(", ", ",");
  const right = new Set<string>();
  for (const { name, sql } of db.all("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name LIKE 'i!_%' ESCAPE '!'"))
    if (plain(wanted.get(String(name).toLowerCase())?.sql) === plain(sql)) right.add(String(name));
    else db.all(`DROP INDEX "${name}"`);
  for (const { name, sql } of wanted.values()) if (!right.has(name)) db.all(sql);
  createValues(db, bp);
  createTotals(db, bp);
  prepareSearch(db, bp, trusted);
}

/** A record as it stands in the table of its collection. */
export const rowOf = (r: SqlRow): Row => ({
  id: String(r.id),
  version: Number(r.version),
  createdAt: String(r.created_at),
  createdBy: String(r.created_by),
  updatedAt: String(r.updated_at),
  updatedBy: String(r.updated_by),
  deletedAt: r.deleted_at === null ? null : String(r.deleted_at),
  data: JSON.parse(String(r.data)) as Data,
});
