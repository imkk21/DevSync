// End-to-end check of group apps: the real routes and socket handlers, with Supabase faked in memory.
// Run: node apps.check.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { Server } from 'socket.io';
import { io as connect } from '../frontend/node_modules/socket.io-client/build/esm/index.js';
import { supabaseAdmin } from './config/supabase.js';
import { initCollab } from './collab.js';
import { initApps, pickEntry, writeLimit } from './controllers/appController.js';
import workspaceRoutes from './routes/workspaces.js';
import miscRoutes from './routes/misc.js';

// ---------- Fake Supabase (only the calls these routes make) ----------
const profile = (id) => ({ id, display_name: id[0].toUpperCase() + id.slice(1), email: `${id}@x.dev` });
const db = {
  profiles: ['olive', 'ed', 'vic', 'mia', 'max', 'stranger'].map(profile),
  workspaces: [{ id: 'w1', name: 'Chess club', description: 'Weekly games', owner_id: 'olive', public_token: 'spectator-token-0123' }],
  workspace_members: [['olive', 'owner'], ['ed', 'editor'], ['vic', 'viewer']].map(([user_id, role]) => ({ workspace_id: 'w1', user_id, role })),
  files: [
    { id: 'f0', workspace_id: 'w1', path: '/notes.md', content: 'private plans', is_folder: false },
    { id: 'f1', workspace_id: 'w1', path: '/app.js', content: 'v1', is_folder: false },
  ],
  test_cases: [], activity: [], apps: [], app_users: [], app_records: [],
};
const KEYS = { apps: ['workspace_id'], app_users: ['workspace_id', 'user_id'] };
let beforeUpdate = null; // runs once just before an update, to stage a clash
function query(table) {
  const filters = [];
  let op = 'select';
  let values;
  let head = false;
  let span = null;
  const embed = (r) => ({
    ...structuredClone(r),
    ...(table === 'app_records' && { profiles: db.profiles.find((p) => p.id === r.created_by) }),
    ...(table === 'apps' && { workspaces: db.workspaces.find((w) => w.id === r.workspace_id) }),
  });
  const run = () => {
    if (op === 'insert') {
      const r = { id: randomUUID(), version: 1, created_at: new Date().toISOString(), ...structuredClone(values) };
      db[table].push(r);
      return [embed(r)];
    }
    if (op === 'upsert') {
      const old = db[table].find((r) => KEYS[table].every((k) => r[k] === values[k]));
      if (old) Object.assign(old, values);
      else db[table].push({ ...values });
      return [];
    }
    if (op === 'update' && beforeUpdate) [beforeUpdate, values] = [beforeUpdate(), values];
    let rows = db[table].filter((r) => filters.every((f) => f(r)));
    if (op === 'update') rows.forEach((r) => Object.assign(r, values));
    if (op === 'delete') db[table] = db[table].filter((r) => !rows.includes(r));
    if (span) rows = rows.slice(span[0], span[1] + 1);
    return rows.map(embed);
  };
  const set = (name) => (v) => ((op = name), (values = v), q);
  const q = {
    select: (_c, opts) => ((head = !!opts?.head), q),
    eq: (k, v) => (filters.push((r) => r[k] === v), q),
    in: (k, v) => (filters.push((r) => v.includes(r[k])), q),
    gte: (k, v) => (filters.push((r) => r[k] >= v), q),
    order: () => q,
    range: (a, b) => ((span = [a, b]), q),
    insert: set('insert'), upsert: set('upsert'), update: set('update'), delete: set('delete'),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0], error: null }),
    then: (resolve) => {
      const rows = run();
      resolve(head ? { count: rows.length, error: null } : { data: rows, error: null });
    },
  };
  return q;
}
supabaseAdmin.from = query;
supabaseAdmin.auth.getUser = async (token) => (token ? { data: { user: { id: token, email: `${token}@x.dev` } }, error: null } : { data: {}, error: new Error('no') });

// ---------- Server and helpers ----------
const app = express();
app.use(express.json());
app.use('/api/workspaces', workspaceRoutes);
app.use('/api', miscRoutes);
const http = createServer(app);
const io = new Server(http);
initCollab(io);
initApps(io);
await new Promise((r) => http.listen(0, r));
const base = `http://localhost:${http.address().port}`;

const call = async (user, method, path, body) => {
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(user && { Authorization: `Bearer ${user}` }) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const refused = async (status, ...args) => assert.equal((await call(...args)).status, status, args.slice(0, 3).join(' '));
const good = async (...args) => {
  const res = await call(...args);
  assert.equal(res.status, 200, `${args.slice(0, 3).join(' ')}: ${res.body.message}`);
  return res.body;
};
const next = (socket, event) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no ${event} arrived`)), 3000);
  socket.once(event, (payload) => { clearTimeout(t); resolve(payload); });
});
const open = async (auth, token) => {
  const socket = connect(base, { auth, transports: ['websocket'] });
  return { socket, joined: await new Promise((r) => socket.emit('app:join', { token }, r)) };
};

// ---------- Publishing ----------
assert.equal(pickEntry(['/docs/index.html', '/index.html', '/about.html']), '/index.html');
assert.equal(pickEntry(['/page.html', '/a.css']), '/page.html');
assert.equal(pickEntry(['/a.html', '/b.html']), null);
await refused(400, 'olive', 'POST', '/workspaces/w1/app'); // no HTML page yet
db.files.push({ id: 'f2', workspace_id: 'w1', path: '/index.html', content: '<h1>Hi</h1>', is_folder: false });
await refused(403, 'ed', 'POST', '/workspaces/w1/app'); // only the owner shares outside the workspace
await refused(403, 'vic', 'GET', '/workspaces/w1/app');
await refused(403, 'stranger', 'POST', '/workspaces/w1/app');
const { token } = await good('olive', 'POST', '/workspaces/w1/app');
assert.ok(token.length >= 20);
console.log('ok  only the owner makes the link, and only when there is a page to publish');

// ---------- Joining ----------
const records = `/apps/${token}/records`;
await refused(401, null, 'GET', `/apps/${token}`);
await refused(404, 'mia', 'GET', '/apps/not-a-real-token-at-all');
const before = await good('mia', 'GET', `/apps/${token}`);
assert.deepEqual([before.joined, before.files, before.workspaceId, before.owner], [false, undefined, undefined, 'Olive']);
await refused(403, 'mia', 'GET', records);
await refused(403, 'mia', 'POST', records, { collection: 'notes', data: {} });
assert.match((await open({ token: 'mia' }, token)).joined.error, /Join this app first/);
await good('mia', 'POST', `/apps/${token}/join`);
await good('max', 'POST', `/apps/${token}/join`);
const mias = await good('mia', 'GET', `/apps/${token}`);
assert.deepEqual(mias.me, { id: 'mia', name: 'Mia', admin: false });
assert.deepEqual(Object.keys(mias.files).sort(), ['/app.js', '/index.html'], 'only web files are published');
assert.equal(db.workspace_members.length, 3, 'using an app never makes you a workspace member');
await refused(403, 'mia', 'GET', '/workspaces/w1');
assert.equal((await good('ed', 'GET', `/apps/${token}`)).me.admin, true);
assert.equal((await good('vic', 'GET', `/apps/${token}`)).me.admin, false, 'viewers use the app like anyone else');
console.log('ok  people sign in and join, and see the app but not the workspace');

// ---------- Shared data ----------
const { socket: max } = await open({ token: 'max' }, token);
let live = next(max, 'app:record');
const note = await good('mia', 'POST', records, { collection: 'notes', data: { text: 'hello', by: 'ignored' } });
assert.deepEqual([note.by, note.byName, note.version], ['mia', 'Mia', 1], 'the server says who added it');
assert.deepEqual(await live, note);
await refused(403, 'max', 'PATCH', `${records}/${note.id}`, { data: { text: 'mine now' } });
await refused(403, 'max', 'DELETE', `${records}/${note.id}`);
live = next(max, 'app:record');
assert.deepEqual((await good('ed', 'PATCH', `${records}/${note.id}`, { data: { pinned: true } })).data, { text: 'hello', by: 'ignored', pinned: true });
assert.equal((await live).version, 2);
console.log('ok  changes arrive live; people change only what they added, admins can change anything');

await refused(403, 'mia', 'POST', records, { collection: 'admin-events', data: { title: 'Fake' } });
await good('olive', 'GET', `/apps/${token}`); // opening it is enough for the people who build it
const event = await good('olive', 'POST', records, { collection: 'admin-events', data: { title: 'Final' } });
await refused(403, 'mia', 'PATCH', `${records}/${event.id}`, { data: { title: 'Nope' } });
for (const data of [null, 'text', [1], { big: 'x'.repeat(10_001) }, { nul: '\0' }]) await refused(400, 'mia', 'POST', records, { collection: 'notes', data });
for (const collection of ['Notes', '1st', '', undefined, 'a b', 'x'.repeat(41)]) await refused(400, 'mia', 'POST', records, { collection, data: {} });
await refused(404, 'mia', 'DELETE', `${records}/not-an-id`);
console.log('ok  admin collections, record shapes and names are enforced by the server');

// Two people change different fields of one record at the same moment: both changes survive
beforeUpdate = () => {
  const r = db.app_records.find((x) => x.id === note.id);
  Object.assign(r, { data: { ...r.data, colour: 'red' }, version: r.version + 1 });
  return null;
};
const merged = await good('mia', 'PATCH', `${records}/${note.id}`, { data: { text: 'edited' } });
assert.deepEqual([merged.data.text, merged.data.colour, merged.version], ['edited', 'red', 4]);
console.log('ok  clashing edits are merged, not lost');

// More rows than Supabase returns in one request
const extra = Array.from({ length: 1500 }, (_, i) => ({ id: `x${i}`, workspace_id: 'w1', collection: 'bulk', data: {}, version: 1, created_by: 'mia', created_at: new Date().toISOString() }));
db.app_records.push(...extra);
db.app_records.push({ ...extra[0], id: 'other', workspace_id: 'w2' });
assert.equal((await good('mia', 'GET', records)).length, 1502, 'every page, and only this app');
db.app_records = db.app_records.filter((r) => r.collection !== 'bulk');

const removed = next(max, 'app:removed');
await good('mia', 'DELETE', `${records}/${note.id}`);
assert.deepEqual(await removed, { id: note.id });
await refused(404, 'mia', 'DELETE', `${records}/${note.id}`);
console.log('ok  long lists load in full, and removals reach everyone');

const t = Date.now();
for (let i = 0; i < 120; i++) assert.equal(writeLimit('busy', t), null);
assert.match(writeLimit('busy', t), /Too many/);
assert.equal(writeLimit('busy', t + 60_000), null);
console.log('ok  120 changes a minute each, then a pause');

// ---------- Updates and turning it off ----------
db.files.find((f) => f.id === 'f1').content = 'v2';
assert.equal((await good('mia', 'GET', `/apps/${token}`)).files['/app.js'], 'v1', 'edits stay private until published');
const published = next(max, 'app:published');
assert.equal((await good('ed', 'POST', '/workspaces/w1/app')).token, token, 'an update keeps the link');
await published;
assert.equal((await good('mia', 'GET', `/apps/${token}`)).files['/app.js'], 'v2');
const status = await good('ed', 'GET', '/workspaces/w1/app');
assert.deepEqual([status.people, status.active], [5, 5]);

const { joined: guest } = await open({ spectate: 'spectator-token-0123' }, token);
assert.match(guest.error, /Sign in/);
await refused(403, 'ed', 'DELETE', '/workspaces/w1/app');
const off = next(max, 'app:off');
await good('olive', 'DELETE', '/workspaces/w1/app');
await off;
await refused(404, 'mia', 'GET', records);
assert.equal((await open({ token: 'max' }, token)).joined.status, 404);
assert.equal(db.app_records.length, 1, 'the data is kept');
const again = await good('olive', 'POST', '/workspaces/w1/app');
assert.notEqual(again.token, token, 'publishing again makes a new link');
console.log('ok  updates keep the link and data; turning it off cuts everyone off at once');

console.log('\nAll group app checks passed');
process.exit(0);
