CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE blueprints (
  rev INTEGER PRIMARY KEY, at TEXT NOT NULL, by TEXT NOT NULL, reason TEXT, body TEXT NOT NULL
);
CREATE TABLE members (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, lang TEXT, roles TEXT, terms TEXT, turns_at TEXT, invited_by TEXT
);
CREATE TABLE keys (
  id TEXT PRIMARY KEY, member TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, label TEXT, scope TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT, used_by TEXT, again_at TEXT, made_by TEXT
);
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY, member TEXT NOT NULL, public_key TEXT NOT NULL, site TEXT NOT NULL, label TEXT, created_at TEXT NOT NULL
);
CREATE TABLE journal (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, tx TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
  approver TEXT, op TEXT NOT NULL, collection TEXT, record TEXT, version INTEGER,
  before TEXT, after TEXT, reason TEXT, agent INTEGER, proof TEXT, via TEXT, work TEXT, undoes TEXT, said TEXT
);
CREATE TABLE opened (
  tx TEXT NOT NULL, collection TEXT NOT NULL, record TEXT NOT NULL, data TEXT NOT NULL, kept TEXT NOT NULL,
  PRIMARY KEY (tx, collection, record)
);
CREATE TABLE stacks (
  id TEXT PRIMARY KEY, file TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, since TEXT NOT NULL, until TEXT NOT NULL, count INTEGER NOT NULL,
  hash TEXT NOT NULL, back TEXT, renames TEXT NOT NULL DEFAULT '[]', erase TEXT NOT NULL DEFAULT '[]',
  collections TEXT NOT NULL, actors TEXT NOT NULL, undoes TEXT NOT NULL, marks TEXT NOT NULL
);
CREATE TABLE cold (
  id TEXT PRIMARY KEY, file TEXT NOT NULL, collection TEXT NOT NULL, at TEXT NOT NULL, count INTEGER NOT NULL, hash TEXT NOT NULL, ranges TEXT NOT NULL,
  renames TEXT NOT NULL DEFAULT '[]', out TEXT NOT NULL DEFAULT '[]', erase TEXT NOT NULL DEFAULT '[]', back TEXT, marks TEXT NOT NULL
);
CREATE TABLE carried (total TEXT NOT NULL, id TEXT NOT NULL, part INTEGER NOT NULL, value NOT NULL, PRIMARY KEY (total, id, part));
CREATE TABLE former (
  seq INTEGER NOT NULL, collection TEXT NOT NULL, record TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, left INTEGER NOT NULL, at TEXT NOT NULL, before TEXT NOT NULL,
  PRIMARY KEY (seq, field)
);
CREATE TABLE marks (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, mark TEXT NOT NULL);
CREATE TABLE changes (
  n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, former TEXT, tx TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
  at TEXT NOT NULL, updated_at TEXT NOT NULL, actor TEXT NOT NULL, name TEXT, steps TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 0, asker TEXT, asked_at TEXT, reason TEXT, subject TEXT, why TEXT, named TEXT, shown TEXT, basis TEXT,
  decided_by TEXT, decided_at TEXT, proof TEXT, note TEXT, ended TEXT,
  due TEXT, work TEXT, other TEXT, result TEXT, error TEXT, say TEXT, finished_at TEXT
);
CREATE TABLE requests (
  actor TEXT NOT NULL, id TEXT NOT NULL, hash TEXT NOT NULL, response TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (actor, id)
);
CREATE TABLE files (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
  by TEXT NOT NULL, at TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, used INTEGER, store TEXT,
  free_at TEXT, due_at TEXT, gone_at TEXT
);
CREATE TABLE uploads (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL,
  part_size INTEGER NOT NULL, token TEXT NOT NULL, store TEXT NOT NULL, kind TEXT NOT NULL, mark TEXT NOT NULL
);
CREATE TABLE upload_parts (upload TEXT NOT NULL, n INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (upload, n));
CREATE TABLE links (
  collection TEXT NOT NULL, record TEXT NOT NULL, field TEXT NOT NULL, file TEXT NOT NULL,
  PRIMARY KEY (collection, record, field, file)
);
CREATE TABLE file_uses (
  file TEXT NOT NULL, collection TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY (file, collection, record)
);
CREATE TABLE outbox (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, hook TEXT NOT NULL, url TEXT NOT NULL, body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL, state TEXT NOT NULL, error TEXT, record TEXT
);
CREATE TABLE jobs (
  name TEXT PRIMARY KEY, next_at TEXT NOT NULL, error TEXT, due TEXT, after TEXT, last_at TEXT, schedule TEXT, own_at TEXT, tally TEXT
);
CREATE TABLE inbox (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, at TEXT NOT NULL, body TEXT, state TEXT NOT NULL, error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT
);
CREATE TABLE proofs (id TEXT PRIMARY KEY, notice TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE notices (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, member TEXT NOT NULL, title TEXT, text TEXT, hidden INTEGER NOT NULL DEFAULT 0,
  once TEXT, records TEXT, state TEXT NOT NULL
, tx TEXT);
CREATE TABLE devices (
  id TEXT PRIMARY KEY, member TEXT NOT NULL, passkey TEXT NOT NULL, label TEXT NOT NULL, at TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL
);
CREATE TABLE offsets (zone TEXT NOT NULL, since TEXT NOT NULL, local TEXT NOT NULL, minutes INTEGER NOT NULL, PRIMARY KEY (zone, since)) WITHOUT ROWID;
CREATE TABLE rates (key TEXT PRIMARY KEY, since INTEGER NOT NULL, count INTEGER NOT NULL);
CREATE TABLE reads (
  collection TEXT NOT NULL, record TEXT NOT NULL, member TEXT NOT NULL, day TEXT NOT NULL, at TEXT NOT NULL, agent INTEGER NOT NULL, via TEXT,
  PRIMARY KEY (collection, record, member, day)
) WITHOUT ROWID;
CREATE TABLE read_days (
  collection TEXT NOT NULL, day TEXT NOT NULL, member TEXT NOT NULL, agent INTEGER NOT NULL, records INTEGER NOT NULL DEFAULT 0, stopped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection, day, member, agent)
) WITHOUT ROWID;
CREATE TABLE erasures (
  collection TEXT NOT NULL, record TEXT NOT NULL, since TEXT NOT NULL, done INTEGER, PRIMARY KEY (collection, record)
) WITHOUT ROWID;
CREATE TABLE sessions (connection TEXT PRIMARY KEY, member TEXT NOT NULL, proven_at TEXT NOT NULL, answered_at TEXT NOT NULL);
CREATE TABLE notes (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, via TEXT, text TEXT,
  collection TEXT, record TEXT, done_at TEXT, holder TEXT, holder_name TEXT, held_until TEXT
);
CREATE TABLE touched (n INTEGER PRIMARY KEY AUTOINCREMENT, collection TEXT NOT NULL, id TEXT NOT NULL);
CREATE TABLE arriving (n INTEGER PRIMARY KEY, part INTEGER NOT NULL, name TEXT NOT NULL, row TEXT NOT NULL);
CREATE TABLE seen (work TEXT PRIMARY KEY, connection TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL);
CREATE TABLE oauth (id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE "c_jobs" (id TEXT PRIMARY KEY, version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, deleted_at TEXT, "f:n" AS (json_extract(data,'$.n')) STORED, "f:title" AS (json_extract(data,'$.title')) STORED, data TEXT NOT NULL, plain TEXT);
CREATE TABLE "c_crew" (id TEXT PRIMARY KEY, version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, deleted_at TEXT, "f:until" AS (json_extract(data,'$.until')) STORED, "f:name" AS (json_extract(data,'$.name')) STORED, data TEXT NOT NULL, plain TEXT);
INSERT INTO "meta"(key,value) VALUES('format','5');
INSERT INTO "meta"(key,value) VALUES('words:jobs','{"fields":["title"],"similar":[],"index":false,"after":null}');
INSERT INTO "meta"(key,value) VALUES('words:crew','{"fields":["name"],"similar":[],"index":false,"after":null}');
INSERT INTO "blueprints"(rev,at,by,reason,body) VALUES(1,'2027-01-01T09:16:43.867Z','owner',NULL,'{"name":"Shop","collections":{"jobs":{"fields":{"title":{"type":"text"},"n":{"type":"number","default":0}}},"crew":{"title":"name","fields":{"name":{"type":"text"},"until":{"type":"date"}}}},"roles":{"helper":{"of":"crew","signIn":true,"where":"until == null or until >= today()","can":{"jobs":{"read":{"fields":["title","n","createdAt","createdBy","updatedAt","updatedBy"]}}}},"till":{"can":{"jobs":{"read":{"fields":["title","n","createdAt","createdBy","updatedAt","updatedBy"]},"create":true,"update":true,"delete":true}},"run":{"jot":true}},"lead":{"can":{"jobs":{"read":{"fields":["title","n","createdAt","createdBy","updatedAt","updatedBy"]},"create":true,"update":true,"delete":true}},"run":{"jot":true},"invite":{"till":3}}},"actions":{"jot":{"input":{"t":{"type":"text"}},"steps":[{"create":"jobs","set":{"title":"=input.t"}}]}},"jobs":{"nightly":{"at":"03:00","run":"jot","input":{"t":"night"}}},"when":{"hello":{"on":["member.join","member.change"],"run":"jot","if":"happened.member != ''x''","input":{"t":"=happened.member"}},"bye":{"on":"member.leave","run":"jot","input":{"t":"=happened.member"}}}}');
INSERT INTO "members"(id,name,role,kind,disabled,created_at,lang,roles,terms,turns_at,invited_by) VALUES('owner','Owner','owner','person',0,'2027-01-01T09:16:43.863Z',NULL,NULL,NULL,NULL,NULL);
INSERT INTO "members"(id,name,role,kind,disabled,created_at,lang,roles,terms,turns_at,invited_by) VALUES('banto','Banto','banto','agent',0,'2027-01-01T09:16:43.864Z',NULL,NULL,NULL,NULL,NULL);
INSERT INTO "members"(id,name,role,kind,disabled,created_at,lang,roles,terms,turns_at,invited_by) VALUES('lea','lea','lead','person',0,'2027-01-01T09:16:43.915Z',NULL,NULL,NULL,NULL,NULL);
INSERT INTO "members"(id,name,role,kind,disabled,created_at,lang,roles,terms,turns_at,invited_by) VALUES('ben','ben','till','person',0,'2027-01-01T09:16:43.918Z',NULL,'["till","lead"]',NULL,NULL,NULL);
INSERT INTO "members"(id,name,role,kind,disabled,created_at,lang,roles,terms,turns_at,invited_by) VALUES('kim','kim','','person',0,'2027-01-01T09:16:43.918Z',NULL,NULL,'[["till",null,"2030-01-02T00:00:00.000Z"]]','2030-01-02T00:00:00.000Z',NULL);
INSERT INTO "members"(id,name,role,kind,disabled,created_at,lang,roles,terms,turns_at,invited_by) VALUES('ann','ann','till','person',1,'2027-01-01T09:16:43.920Z',NULL,NULL,NULL,NULL,NULL);
INSERT INTO "members"(id,name,role,kind,disabled,created_at,lang,roles,terms,turns_at,invited_by) VALUES('bot','bot','till','agent',0,'2027-01-01T09:16:43.921Z',NULL,NULL,NULL,NULL,NULL);
INSERT INTO "passkeys"(id,member,public_key,site,label,created_at) VALUES('k','owner','','else.where','phone','2026-01-01');
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(1,'tx_1mb88k1yv8z25b0h8sjx1','2027-01-01T09:16:43.867Z','owner',NULL,'apply',NULL,NULL,NULL,NULL,'{"blueprint":1,"changes":[{"path":"name","kind":"change","careful":false},{"path":"collections.jobs","kind":"add","careful":false},{"path":"collections.crew","kind":"add","careful":false},{"path":"actions.jot","kind":"add","careful":false},{"path":"roles.helper","kind":"add","careful":true,"before":null,"after":{"of":"crew","signIn":true,"where":"until == null or until >= today()","can":{"jobs":{"read":{"fields":["title","n","createdAt","createdBy","updatedAt","updatedBy"]}}}}},{"path":"roles.till","kind":"add","careful":false},{"path":"roles.lead","kind":"add","careful":true,"before":null,"after":{"can":{"jobs":{"read":{"fields":["title","n","createdAt","createdBy","updatedAt","updatedBy"]},"create":true,"update":true,"delete":true}},"run":{"jot":true},"invite":{"till":3}}},{"path":"jobs.nightly","kind":"add","careful":false},{"path":"when.hello","kind":"add","careful":false},{"path":"when.bye","kind":"add","careful":false}]}',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(2,'tx_1mb88k20ab5yptqt4pd10','2027-01-01T09:16:43.914Z','owner',NULL,'save_member',NULL,NULL,NULL,NULL,'{"member":{"id":"lea","name":"lea","role":"lead","kind":"person","disabled":false}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(3,'tx_1mb88k20e0jygxw2j9nc9','2027-01-01T09:16:43.918Z','owner',NULL,'save_member',NULL,NULL,NULL,NULL,'{"member":{"id":"ben","name":"ben","role":"till","roles":["till","lead"],"kind":"person","disabled":false}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(4,'tx_1mb88k20e0jygxwwj9v4q','2027-01-01T09:16:43.918Z','owner',NULL,'save_member',NULL,NULL,NULL,NULL,'{"member":{"id":"kim","name":"kim","role":"till","terms":{"till":{"until":"2030-01-01"}},"kind":"person","disabled":false}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(5,'tx_1mb88k20f3dydejf94jrw','2027-01-01T09:16:43.919Z','owner',NULL,'save_member',NULL,NULL,NULL,NULL,'{"member":{"id":"ann","name":"ann","role":"till","kind":"person","disabled":false}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(6,'tx_1mb88k20g53pg7mhxx20q','2027-01-01T09:16:43.920Z','owner',NULL,'save_member',NULL,NULL,NULL,NULL,'{"member":{"id":"ann","name":"ann","role":"till","kind":"person","disabled":true}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(7,'tx_1mb88k20h9c5scjbj2m8m','2027-01-01T09:16:43.921Z','owner',NULL,'save_member',NULL,NULL,NULL,NULL,'{"member":{"id":"bot","name":"bot","role":"till","kind":"agent","disabled":false}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal"(seq,tx,at,actor,approver,op,collection,record,version,before,after,reason,agent,proof,via,work,undoes,said) VALUES(8,'tx_1mb88k20h9c5scm494aj6','2027-01-01T09:16:43.921Z','owner',NULL,'create','jobs','jobs_1mb88k20h9c5scnt2h98c',1,NULL,'{"title":"before","n":0}',NULL,NULL,NULL,NULL,NULL,NULL,'2680f808d0ac30a6915d65b36a59e8e78199745ddb1d22383b53b7d8699e7482');
INSERT INTO "changes"(n,id,former,tx,kind,state,at,updated_at,actor,name,steps,round,asker,asked_at,reason,subject,why,named,shown,basis,decided_by,decided_at,proof,note,ended,due,work,other,result,error,say,finished_at) VALUES(1,'tx_1mb88k20n3vr0dyprhv57',NULL,'tx_1mb88k20n3vr0dyprhv57','one','waiting','2027-01-01T09:16:43.925Z','2027-01-01T09:16:43.925Z','{"id":"banto","name":"B","role":"banto","kind":"agent"}',NULL,'[{"op":"save_member","input":{"id":"w1","role":"till","kind":"agent","terms":{"till":{"until":"2030-01-01"}}},"who":{"id":"banto","name":"B","role":"banto","kind":"agent"}}]',1,'{"id":"banto","name":"B","role":"banto","kind":"agent"}','2027-01-01T09:16:43.925Z',NULL,'[]','["Save a member"]',NULL,'[{"member":{"id":"w1","name":"w1","role":"till","terms":{"till":{"until":"2030-01-01"}},"kind":"agent","disabled":false}}]','{"now":"2027-01-01T09:16:43.925Z","entries":[],"still":[],"rev":1,"given":{}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "changes"(n,id,former,tx,kind,state,at,updated_at,actor,name,steps,round,asker,asked_at,reason,subject,why,named,shown,basis,decided_by,decided_at,proof,note,ended,due,work,other,result,error,say,finished_at) VALUES(2,'tx_1mb88k20r342ne39abwfc',NULL,'tx_1mb88k20r342ne39abwfc','one','waiting','2027-01-01T09:16:43.928Z','2027-01-01T09:16:43.928Z','{"id":"banto","name":"B","role":"banto","kind":"agent"}',NULL,'[{"op":"save_member","input":{"id":"w2","role":"till"},"who":{"id":"banto","name":"B","role":"banto","kind":"agent"}}]',1,'{"id":"banto","name":"B","role":"banto","kind":"agent"}','2027-01-01T09:16:43.928Z',NULL,'[]','["Save a member"]',NULL,'[{"member":{"id":"w2","name":"w2","role":"till","kind":"person","disabled":false}}]','{"now":"2027-01-01T09:16:43.928Z","entries":[],"still":[],"rev":1,"given":{}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "changes"(n,id,former,tx,kind,state,at,updated_at,actor,name,steps,round,asker,asked_at,reason,subject,why,named,shown,basis,decided_by,decided_at,proof,note,ended,due,work,other,result,error,say,finished_at) VALUES(3,'tx_1mb88k20scrx8ykm9d5q6',NULL,'tx_1mb88k20scrx8ykm9d5q6','one','waiting','2027-01-01T09:16:43.929Z','2027-01-01T09:16:43.929Z','{"id":"banto","name":"B","role":"banto","kind":"agent"}',NULL,'[{"op":"invite","input":{"member":"w3","name":"W","role":"banto","terms":{"banto":{"until":"2030-01-01"}}},"who":{"id":"banto","name":"B","role":"banto","kind":"agent"}}]',1,'{"id":"banto","name":"B","role":"banto","kind":"agent"}','2027-01-01T09:16:43.929Z',NULL,'[]','["Invite a person"]',NULL,'[{"invited":"key_1mb88k20t8cq6bsgd51nq","member":"w3","name":"W","role":"banto","terms":[{"role":"banto","until":"2030-01-01"}],"added":true}]','{"now":"2027-01-01T09:16:43.929Z","entries":[],"still":[],"rev":1,"given":{}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "changes"(n,id,former,tx,kind,state,at,updated_at,actor,name,steps,round,asker,asked_at,reason,subject,why,named,shown,basis,decided_by,decided_at,proof,note,ended,due,work,other,result,error,say,finished_at) VALUES(4,'tx_1mb88k20v4ycce7gzm571',NULL,'tx_1mb88k20v4ycce7gzm571','one','waiting','2027-01-01T09:16:43.931Z','2027-01-01T09:16:43.931Z','{"id":"banto","name":"B","role":"banto","kind":"agent"}',NULL,'[{"op":"invite","input":{"people":[{"member":"w4","name":"W","role":"banto","terms":{"banto":{"until":"2030-01-01"}}}]},"who":{"id":"banto","name":"B","role":"banto","kind":"agent"}}]',1,'{"id":"banto","name":"B","role":"banto","kind":"agent"}','2027-01-01T09:16:43.931Z',NULL,'[]','["Invite a person"]',NULL,'[{"invited":"key_1mb88k20v4yccea9vcafj","member":"w4","name":"W","role":"banto","terms":[{"role":"banto","until":"2030-01-01"}],"added":true}]','{"now":"2027-01-01T09:16:43.931Z","entries":[],"still":[],"rev":1,"given":{}}',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "jobs"(name,next_at,error,due,after,last_at,schedule,own_at,tally) VALUES('nightly','9999',NULL,NULL,NULL,NULL,'[null,"03:00",null,"UTC","input"]','2027-01-02T03:00:00.000Z',NULL);
INSERT INTO "inbox"(id,name,at,body,state,error,attempts,next_at) VALUES('when:hello:tx_1mb88k20ab5yptqt4pd10:lea','when:hello','2027-01-01T09:16:43.915Z','[{"event":"member.join","happened":{"member":"lea","name":"lea","kind":"person","role":"lead","roles":["lead"],"before":[],"by":"owner"}}]','waiting',NULL,0,'2027-01-01T09:16:43.915Z');
INSERT INTO "inbox"(id,name,at,body,state,error,attempts,next_at) VALUES('when:hello:tx_1mb88k20e0jygxw2j9nc9:ben','when:hello','2027-01-01T09:16:43.918Z','[{"event":"member.join","happened":{"member":"ben","name":"ben","kind":"person","role":"till","roles":["till","lead"],"before":[],"by":"owner"}}]','waiting',NULL,0,'2027-01-01T09:16:43.918Z');
INSERT INTO "inbox"(id,name,at,body,state,error,attempts,next_at) VALUES('when:hello:tx_1mb88k20e0jygxwwj9v4q:kim','when:hello','2027-01-01T09:16:43.919Z','[{"event":"member.join","happened":{"member":"kim","name":"kim","kind":"person","role":"till","roles":["till"],"before":[],"by":"owner"}}]','waiting',NULL,0,'2027-01-01T09:16:43.919Z');
INSERT INTO "inbox"(id,name,at,body,state,error,attempts,next_at) VALUES('when:hello:tx_1mb88k20f3dydejf94jrw:ann','when:hello','2027-01-01T09:16:43.920Z','[{"event":"member.join","happened":{"member":"ann","name":"ann","kind":"person","role":"till","roles":["till"],"before":[],"by":"owner"}}]','waiting',NULL,0,'2027-01-01T09:16:43.920Z');
INSERT INTO "inbox"(id,name,at,body,state,error,attempts,next_at) VALUES('when:bye:tx_1mb88k20g53pg7mhxx20q:ann','when:bye','2027-01-01T09:16:43.920Z','[{"event":"member.leave","happened":{"member":"ann","name":"ann","kind":"person","role":"till","roles":["till"],"before":["till"],"by":"owner"}}]','waiting',NULL,0,'2027-01-01T09:16:43.920Z');
INSERT INTO "inbox"(id,name,at,body,state,error,attempts,next_at) VALUES('when:hello:tx_1mb88k20h9c5scjbj2m8m:bot','when:hello','2027-01-01T09:16:43.921Z','[{"event":"member.join","happened":{"member":"bot","name":"bot","kind":"agent","role":"till","roles":["till"],"before":[],"by":"owner"}}]','waiting',NULL,0,'2027-01-01T09:16:43.921Z');
INSERT INTO "rates"(key,since,count) VALUES('banto:',1798795003925,4);
INSERT INTO "c_jobs"(id,version,created_at,created_by,updated_at,updated_by,deleted_at,data,plain) VALUES('jobs_1mb88k20h9c5scnt2h98c',1,'2027-01-01T09:16:43.921Z','owner','2027-01-01T09:16:43.921Z','owner',NULL,'{"title":"before","n":0}',NULL);
CREATE INDEX journal_tx ON journal(tx);
CREATE INDEX journal_record ON journal(collection, record, seq);
CREATE INDEX stacks_last ON stacks(last);
CREATE INDEX stacks_erase ON stacks(id) WHERE erase != '[]';
CREATE INDEX cold_collection ON cold(back, collection);
CREATE INDEX cold_erase ON cold(id) WHERE erase != '[]';
CREATE INDEX former_value ON former(collection, field, value, seq);
CREATE INDEX former_record ON former(collection, record);
CREATE INDEX links_file ON links(file);
CREATE INDEX file_uses_record ON file_uses(collection, record);
CREATE INDEX outbox_due ON outbox(state, next_at);
CREATE INDEX inbox_due ON inbox(next_at) WHERE next_at IS NOT NULL;
CREATE INDEX inbox_at ON inbox(at);
CREATE INDEX proofs_at ON proofs(at);
CREATE UNIQUE INDEX notices_once ON notices(member, once) WHERE once IS NOT NULL;
CREATE INDEX notices_member ON notices(member, at);
CREATE INDEX notices_kept ON notices(at) WHERE title IS NOT NULL;
CREATE INDEX devices_member ON devices(member);
CREATE INDEX offsets_local ON offsets(zone, local, minutes);
CREATE INDEX reads_day ON reads(collection, day, member);
CREATE INDEX erasures_waiting ON erasures(collection, since) WHERE done IS NULL;
CREATE INDEX notes_open ON notes(held_until) WHERE done_at IS NULL;
CREATE INDEX notes_record ON notes(collection, record);
CREATE INDEX changes_tx ON changes(tx);
CREATE INDEX changes_former ON changes(former) WHERE former IS NOT NULL;
CREATE INDEX changes_open ON changes(state) WHERE finished_at IS NULL;
CREATE INDEX changes_due ON changes(due) WHERE due IS NOT NULL;
CREATE INDEX changes_decided ON changes(decided_at) WHERE decided_at IS NOT NULL;
CREATE INDEX changes_import ON changes(finished_at) WHERE kind = 'import';
CREATE INDEX journal_undoes ON journal(undoes) WHERE undoes IS NOT NULL;
CREATE INDEX notices_tx ON notices(tx) WHERE title IS NOT NULL;
CREATE INDEX journal_collection ON journal(collection);
CREATE INDEX journal_actor ON journal(actor);
CREATE INDEX members_turn ON members(turns_at) WHERE turns_at IS NOT NULL;
CREATE INDEX files_due ON files(due_at) WHERE gone = 0 AND due_at IS NOT NULL;
CREATE INDEX files_gone ON files(id) WHERE gone = 1;
CREATE INDEX "i_jobs__recent" ON "c_jobs"(created_at DESC, id DESC);
CREATE INDEX "i_crew__recent" ON "c_crew"(created_at DESC, id DESC);
CREATE INDEX "i_meta__folded_1" ON meta(key) WHERE key = '';
