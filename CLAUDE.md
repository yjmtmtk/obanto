# Developing Obanto

This is for changing the engine. To set up or use a workspace, follow "For the AI" in README.md instead, and work in the folder of the workspace.

- How to write a blueprint: docs/blueprint.md. Why it is built this way: docs/design.md.
- Leave out what loses its meaning as AIs get smarter and faster, such as ready-made screens. Build what gets better as AIs get better, such as rules that hold, confirmations, the journal and undo. Ask this of every addition ("What gets built" in docs/design.md).
- Add no runtime dependencies. Node runs the TypeScript by stripping types, so no enums and no parameter properties.
- Every write goes through `Workspace.write()`, every read through `Workspace.select()`. Do not check permissions anywhere else.
- Expressions only become SQL. Do not add an evaluator in JavaScript.
- To add an operation, add one entry to the table in src/entry/ops.ts. HTTP, MCP and the CLI pick it up.
- The folders of src/ are layers, from the top: cli, hosts, entry, core, blueprint, sql, common. A file uses its own folder and those below (test/layers.test.ts). What belongs where: "Shape" in docs/design.md. cli.ts and version.ts stay where they are: copies of Obanto from before find them there when they upgrade.
- The core (src/core/ and below) knows no particular use, such as websites. Sites and apps are made outside and use the API. There are no plugins.
- src/core/workspace.ts must not import node: modules that Workers lacks.
- After changing web/, docs/blueprint.md, docs/rest.md or docs/guides/, run `npm run assets`.
- Markdown is turned into HTML by the Rust crate in md2html/ (see its README). The built src/hosts/md2html.wasm is in the repository, so nobody needs Rust to use Obanto. After changing the crate, run `cargo test` in it, then `npm run md2html`. `npm run md2html -- --check` tells whether the file is what the source builds.
- Keep it fast. One operation asks the database few times, never once per row, and reads no growing table from end to end. test/speed.test.ts checks this with query plans; add new operations there. Measure at 100,000 rows. Add an index only when a measurement shows it pays. Background work goes in small batches. Never trade permission checks or the journal for speed.
- Fix causes, not places. When something is wrong, look for the same cause elsewhere, repair it where it is decided, and add a test that would find the next one by itself.
- Some things are decided in one place, and only there:
  - What a change is: `tx.entries`, one per record, from what it was to what it is. The preview, the journal, undo, hooks, `when` and requests read it. Never work out "the change" again.
  - What counts as a change: `isChange()` in src/core/change.ts. What came and went, or ends as it was, is none, so nobody is asked and no version is made.
  - How a change stands that did not end with its call, and which state may follow which: src/core/changes.ts. `move()` is the only one that changes a state. What carries one out, whoever began it: `perform()` in src/core/requests.ts, and whether it is what the person saw: `assertSame()` there, called by `concluded()`.
  - That nothing is saved over an open confirmation: `commit()`. Work that goes on in batches has to ask before it begins.
  - What a visitor hears of a refusal: `call()` in src/entry/ops.ts.
  - What an AI reads before it is connected (/llms.txt): src/entry/welcome.ts. It is public: how to connect, nothing of what is here. When an AI has the first word, and what it is for: `opening()` there.
  - What a record is called: `titlesOf()`.
  - How a long guide comes in parts, so that no tool cuts it: `inParts()` in src/entry/parts.ts. No section (`##`) may be longer than a part.
  - Which ways to write a word are the same for a search: `fold()` in src/sql/fold.ts. When it or `keyOf()` there changes, raise `FOLDED`, and every workspace reads its records in again. Any piece of a text must stay a piece of what `fold()` makes of the text.
  - What is kept beside a record so that it is found: `spell()` in src/sql/search.ts, in the column `plain`. Whatever writes `data` past `put()` writes that too.
  - Which records look like one that is there, and who hears of it: `pairs()` in src/core/similar.ts.
  - What a reader sees of a change: `glimpse()`.
  - What a role may do with a collection, and whether it runs an action: `grantOf()` and `runOf()` in src/blueprint/rights.ts. Never read `can` or `run` of a role elsewhere.
  - Which roles somebody has: `rolesOf()` in src/common/actors.ts. `actor.role` is only the first one, and is asked alone only about owner and banto.
  - Who is a member, which is an owner, whoever has the role banto and programs, and the roles of each: `member()` in src/core/people.ts, and `among()` there finds the people of a role, records too. Never read `role` or `roles` of the table members elsewhere. People from before 0.61 may still be among them. No new ones come: `put()` there.
  - How an AI gets its key, when that key ends (`connections`, also for those there are: `spanConnections()`), and that a code was used before: `connect()`, `authenticate()` and `usedBefore()` in src/core/people.ts. Who lets in another AI of their own unasked: `mayAddOwn()` there.
  - What a role may do more than another: `beyond()` in src/blueprint/rights.ts. Whatever new a role can have is added there.
  - How several roles come together: what is seen of a record in `sightOf()` in src/blueprint/rights.ts, which `select()` and expressions of a caller go by; what is written in `fitting()`, `writable()` and `enforce()` in src/core/workspace.ts, one role for the whole change; what takes two rights at once in `within()` in src/common/actors.ts. `readable()` names fields that show somewhere, `sees()` those of one record.
  - Who may sign in to an app made elsewhere: `mayEnter()` in src/core/people.ts. It is asked again with every request. What such an app may do here: `outside` in src/common/standard.ts.
  - Who a customer is, a record with a role (`of`), and which roles fit it at this moment: `who()` in src/core/customers.ts. Whom a program speaks for: `behalf()` there, and in which roles: `spoken()` in src/blueprint/rights.ts. They are no members: never let one through by `kind !== "public"` where only members belong. What is written down about them is the id; the name comes from `called()`.
  - Whether somebody did a thing by hand, or something they did set it off: `tx.byItself` and `tx.followed`. `exempt()` in src/core/requests.ts spares whoever may approve only what they did by hand.
  - Who somebody is who works here and is a record (`of` and `signIn`), and which roles they have, now (`who()`) or ever (`held()`): src/core/persons.ts. Whoever gives a role or a way in may do all of it: `gives()` there, asked in `settle()` for every change, and `mayInvite()`. That such a role goes by its own record only: `local()`. Whatever takes words out of a record calls `erased()` first. `member()`, `expected()` and `among()` in src/core/people.ts answer for records and members, so ask those.
  - Whether somebody has to agree to something serious (a role, a way in, erasing for good, a looser blueprint): `agree()` in src/core/assent.ts, from `may` and `said`. Never push to `tx.asks` for such a thing elsewhere, and never let who the actor is stand for their having seen it. What was given goes into `tx.given`, which an approval is held to.
  - Which headers go with a hook, and what they may hold: src/blueprint/outside.ts, with `filledIn()`. A secret is put in only in src/hosts/work.ts, at the moment of sending.
  - What a stored blueprint from an earlier version still means: `stored()` in src/blueprint/blueprint.ts leaves out what is gone. Never parse one elsewhere, and never ask elsewhere whether an event exists. What of an old row goes along to another place: `rowFor()` in src/core/schema.ts. test/from-0.60.sql is a workspace that 0.60.2 made, for test/members.test.ts.
  - What is true of an operation besides what it does, such as whether an app may use it or a copy has it: its entry in src/common/standard.ts. Never keep a list of operations elsewhere.
  - How a part of a blueprint has to be written: src/blueprint/collections.ts, src/blueprint/actions.ts, src/blueprint/roles.ts, src/blueprint/triggers.ts (`jobs`, `when`) and src/blueprint/outside.ts (`hooks`, `inbox`, `apps`), with what they share in src/blueprint/shape.ts. What its expressions may say: `expressions()` in src/blueprint/blueprint.ts, after the shape of everything is right.
  - What `true` of a role stands for: `writtenOut()` in src/blueprint/rights.ts when a blueprint is read, `spelledOut()` in src/blueprint/reach.ts when one is saved.
  - Whether a refusal may quote its condition: `quotes()` in src/core/workspace.ts. Whatever new refuses by an expression asks it.
  - Whether two values say the same: `alike()` in src/common/json.ts.
  - Which fields reach someone who may not read them: `reaches()` in src/blueprint/reach.ts. Whatever new comes out to people, or leaves the workspace, is added there.
  - What an expression depends on, the fields and the time zone: compiling says so (`Scope.reads`, `Scope.zoned`). Never look for words in its text.
  - Whether an expression can mean anything, so that it is not accepted and then never does what it says: src/sql/fits.ts. A new function or type of field gets its sort in `sortOf()` there, and test/fits.test.ts puts everything together with everything.
  - What a person reads of a refusal is put into words only when it leaves, from its `say` (`Entry` in src/common/errors.ts): `spoken()` and `tell()` in src/common/messages.ts. Never put words of one language into `say`.
  - How long a question may take: `limitWork()` in src/core/workspace.ts. What one of a visitor took: `asked()` there.
  - What waits until a change is complete, such as notices and the confirmations of a role: `tx.last`. Answers are functions, called at the very end.
  - What a trial is and what passes between a workspace and its copy: src/core/trial.ts for the real one, src/core/copy.ts for the copy, src/entry/hear.ts for what the copy does when spoken to. Whatever can leave a workspace asks `copy.about` or has `copy: false` in src/common/standard.ts. Whatever erases for good calls `trial.erases()`. How two changes of a blueprint come together: src/blueprint/merge.ts.
  - How a workspace moves into an empty one, and that nothing of it counts before its last part: src/core/arrival.ts.
  - What comes along when the whole database goes back to an earlier moment: src/core/rewind.ts.
  - Where Cloudflare keeps a new workspace: src/hosts/near.ts.
  - What is true of a table of the workspace's own: its entry in `TABLES` in src/core/schema.ts. Whether it keeps words of records (`purge` goes through those), whether it goes along when the workspace moves, and if not why, what becomes of it when the database goes back, and the SQL that makes it. Never keep a list of tables elsewhere.
  - What can have work later: `duties` in src/core/workspace.ts. `nextWake()` asks them all with one question to the database.
  - What kind of value an expression gives (a day, a moment, yes or no): `kindOf()` in src/sql/expr.ts. How a number comes out: `tidy()` there.
  - Which records a reference with `match` concerns, and what it finds: src/core/links.ts. What a change looks like without the links that only followed: `writtenIn()` there. Whether nobody writes a field: `isComputed()`, `isFound()` and `isOpen()` in src/common/types.ts.
  - What is closed, and what it goes on showing: src/core/locks.ts, in the column `kept`. Which computed fields stay: `staysOf()` in src/sql/expr.ts, from what compiling says. Whoever writes needs no check for it: `judge()` sees every change in `settle()`.
  - What of the journal is in the archive, and how it is read, written and erased there: src/core/stacks.ts. Whatever reads old entries asks `along()` or `whole()` there, never `journal` alone.
  - How a file of the archive is written, read, checked, put on record, written anew and cleared, whoever it belongs to: `Vault` in src/core/vault.ts.
  - Which records may go to the archive, which files a question needs, and how records come back: src/core/cold.ts. Whatever reads records asks through `reach()` there, whatever writes them calls `back()` first. Whoever calls the workspace from outside does it inside `reaching()` in src/core/stacks.ts.
  - What undo does with a record: `weigh()` and `putBack()` in src/core/past.ts. Whether what others changed since stands in the way of a change: `inTheWay()` in src/core/since.ts. How somebody hears of it: `told()` there.
  - What else than a change can set off an action, and what it tells: `KINDS` in src/core/events.ts. Whatever happens says so there with `happened()`, in the transaction it happens in; whatever sends records or a file out asks `exporting()` or `opening()` before. A new event is an entry in that table and one call.
  - Which totals and formulas a change moves, for entries of `when` that compare them with `before`: src/core/figures.ts. Whatever writes records calls `heed()` before it does, and what opens closed ones `loosen()`. How records are found back along what an expression reads: `readings()`, `touches()` and `concerned()` in src/core/links.ts.
  - Who read what, and when it is enough: src/core/reads.ts. Whatever hands out what is in a record says which with `gave()`, `handed()` or `showed()` there; what only looks runs in `aside()`. `during()` counts, around every operation in src/entry/ops.ts.
  - How something leaves everything that has its words, whole records or some fields: `erase()` in src/core/eraser.ts. Which records go by themselves and when: src/core/expiry.ts. Whether a rule takes more than before: `erasesMore()` there.
  - Whether a rule that was broken before may stay broken: `measure()` in src/core/worse.ts, from the parts `demandOf()` in src/sql/expr.ts gives. Whatever opens a transaction that may end so goes through `bearing()` in src/core/workspace.ts, which runs it again.
  - Which totals are kept as records are written, and which are counted when read: `keptOf()` in src/sql/expr.ts. src/sql/totals.ts keeps them, with triggers, so nothing that writes has to think of them.
  - Which fields have a column beside the JSON of a record: `columnsOf()` in src/sql/expr.ts. How a field is read: `column()` there. Never write `json_extract(data, …)` for one. SQLite makes the columns from `data` (src/sql/tables.ts), so whoever writes, writes `data` only.
  - What a field is called in names of the database: `dbName()` in src/sql/expr.ts, since SQLite does not tell `state` and `State` apart. Indexes get theirs in `createCollections()`.
  - What `plan` says: it is `apply`, taken back.
  - What SQLite computes once and what stays below the limits of a Durable Object: `Frame` in src/sql/expr.ts. A value needed twice, or too high, becomes a column of a row below; `computeAll()` shares them between several values of a record. Names go by how deep they stand, so what computes the same reads the same. Never write a long piece of SQL out twice yourself. test/helpers.ts holds every statement of every test to those limits, and asks each again without indexes: the answer has to be the same.
- src/core/workspace.ts holds what cannot be taken apart: permissions, reading, the transaction, requests. Everything else is a part in a file of its own (the list is under "Shape" in docs/design.md). What the workspace gives its parts is described once, in `Core` (src/core/core.ts). A part picks what it needs of it, and gets it from `own` in src/core/workspace.ts. Do the same with what is new.
- What people type on the command line: src/cli/args.ts. How it reaches a workspace: src/cli/connect.ts, and every request to one far away goes through `reach()` in src/cli/reach.ts, never through `fetch` itself. A new command is one function and one entry in a table of src/cli.ts.
- These tests look for faults nobody thought of. Run them longer after a change to what they cover: `RANDOM=2000 node --test test/random.test.ts` (made-up workspaces), `REACH=100000 … test/reach.test.ts` (hidden fields through every operation), `ZONES=all … test/zones.test.ts` (clocks); `DEEP=2000 … test/deep.test.ts` (computed fields on computed fields); `TOTALS=500 … test/totals.test.ts` (kept totals); `LINKS=500 … test/links.test.ts` (references with `match`); `FIGURES=2000 … test/figures.test.ts` (totals that set something off); `LOCKS=300 … test/lock.test.ts` (closed records); `COLD=48 … test/cold.test.ts` (records in the archive); `SHOWN=2000 … test/shown.test.ts` (who sees what as fields come and go); `STATES=2000 … test/states.test.ts` (approving, planning and taking back in any order); `ROLES=2000 … test/roles.test.ts` (several roles against each one alone); `READS=6000 … test/reads.test.ts` (whatever shows a record has it written down); `ERASE=600 … test/erase.test.ts` (what is due leaves no word, whatever happened before); `ASSENT=1500 … test/assent.test.ts` (who can do more after a change, and who knew); `BROKEN=40000 … test/broken.test.ts` (blueprints with something wrong anywhere); `SITE=1500 … test/site.test.ts` (what a site can do as roles change); test/forget.test.ts looks for what a purge leaves behind.
- Check with `npm run check` and `npm test`.

## Releases

- People upgrade from version to version with `obanto upgrade`. A version is the commit on main that raises VERSION in src/version.ts, so what comes after it reaches them with the next one.
- To release: have everything tested on main, then in one last commit raise the version in src/version.ts, package.json and package-lock.json, and add what changed for people to CHANGELOG.md and docs/ja/changelog.md. Push.
- Raise FORMAT in src/version.ts only when an earlier engine could not work with the data any more, and then above MOVED, which a workspace gets by using the archive. After that nobody can go back, so prefer additions an earlier engine ignores.

## Language

- Code, comments, errors, the CLI, and everything an AI reads are in English.
- Whatever a person reads on a page, in a confirmation or on a form comes from src/common/messages.ts, in English and Japanese. Labels in a blueprint stay as the workspace wrote them.
- During development every document also exists in Japanese: docs/ja/ and README.ja.md. Change both together. Presets come in both too: blueprints/ and blueprints/ja/.
