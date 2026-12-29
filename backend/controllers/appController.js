// Group apps: a workspace's web page, published at its own link, with data everyone in it shares.
// People who use an app sign in and join it. They don't become workspace members, so they never
// see the workspace's chat, tasks or people.
import { randomBytes } from 'node:crypto';
import { supabaseAdmin } from '../config/supabase.js';
import { getRole, canEdit } from '../services/access.js';
import { logActivity } from '../services/events.js';
import { readTree } from './workspaceController.js';

const MAX_APP_BYTES = 1_000_000;
const MAX_RECORDS = 5000;
const MAX_RECORD_CHARS = 10_000;
const WRITES_PER_MINUTE = 120;
const PAGE = 1000; // Supabase returns at most this many rows per request
const COLLECTION_RE = /^[a-z][a-z0-9_-]{0,39}$/;
const RECORD = 'id, collection, data, version, created_by, created_at, profiles(display_name)';

let io;
const room = (workspaceId) => `app:${workspaceId}`;
const send = (workspaceId, event, payload) => io?.to(room(workspaceId)).emit(event, payload);

const fail = (status, message) => Object.assign(new Error(message), { status });
// Express 4 doesn't catch async errors, so every handler goes through here
const handler = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
};
const ok = ({ data, error }) => {
  if (error) throw error;
  return data;
};

// ---------- Publishing (workspace members) ----------

// The page to publish: the index.html nearest the top, or the only HTML file there is
export function pickEntry(paths) {
  const pages = paths.filter((p) => /\.html?$/i.test(p));
  const index = pages.filter((p) => /\/index\.html?$/i.test(p)).sort((a, b) => a.length - b.length)[0];
  return index || (pages.length === 1 ? pages[0] : null);
}

async function requireRole(workspaceId, userId, allowed, message) {
  const role = await getRole(workspaceId, userId);
  if (!allowed(role)) throw fail(403, message);
  return role;
}

async function appStatus(workspaceId) {
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const people = () => supabaseAdmin.from('app_users').select('user_id', { count: 'exact', head: true }).eq('workspace_id', workspaceId);
  const [app, all, active] = await Promise.all([
    supabaseAdmin.from('apps').select('token, published_at').eq('workspace_id', workspaceId).maybeSingle(),
    people(),
    people().gte('last_used_at', week),
  ]);
  return { token: ok(app)?.token ?? null, published_at: app.data?.published_at ?? null, people: all.count ?? 0, active: active.count ?? 0 };
}

export const getAppStatus = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, canEdit, 'Only editors can manage the app');
  return appStatus(id);
});

// First publish makes the link (owner only, like every other way of sharing outside the workspace).
// After that, editors can publish updates to the same link.
export const publishApp = handler(async (req) => {
  const { id } = req.params;
  const role = await requireRole(id, req.user.id, canEdit, 'Only editors can publish the app');
  const live = ok(await supabaseAdmin.from('apps').select('token').eq('workspace_id', id).maybeSingle())?.token;
  if (!live && role !== 'owner') throw fail(403, 'Only the owner can publish the app for the first time');

  const { files } = await readTree(id);
  const web = files.filter((f) => !f.is_folder && /\.(html?|css|m?js)$/i.test(f.path));
  const entry = pickEntry(web.map((f) => f.path));
  if (!entry) throw fail(400, 'Add an index.html file first. That page becomes the app.');
  if (web.reduce((n, f) => n + f.content.length, 0) > MAX_APP_BYTES) throw fail(413, 'The app is too large. Keep its HTML, CSS and JavaScript under 1 MB.');

  const published_at = new Date().toISOString();
  ok(await supabaseAdmin.from('apps').upsert({
    workspace_id: id,
    token: live || randomBytes(18).toString('base64url'),
    entry,
    files: Object.fromEntries(web.map((f) => [f.path, f.content])),
    published_by: req.user.id,
    published_at,
  }));
  await logActivity(id, req.user.id, live ? 'app_updated' : 'app_on');
  send(id, 'app:published', { published_at });
  return appStatus(id);
});

// The link stops working for everyone. The data stays; publishing again makes a new link.
export const unpublishApp = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, (r) => r === 'owner', 'Only the owner can turn the app off');
  ok(await supabaseAdmin.from('apps').update({ token: null }).eq('workspace_id', id));
  await logActivity(id, req.user.id, 'app_off');
  send(id, 'app:off', {});
  io?.in(room(id)).socketsLeave(room(id));
  return appStatus(id);
});

// ---------- Using an app (anyone signed in who has the link) ----------

async function findApp(token, columns = 'workspace_id') {
  const app = typeof token === 'string' && token.length >= 16
    ? ok(await supabaseAdmin.from('apps').select(columns).eq('token', token).maybeSingle())
    : null;
  if (!app) throw fail(404, 'This app is no longer shared');
  return app;
}

// The app, plus whether this person may manage it. Throws unless they've joined.
async function openApp(token, userId) {
  const { workspace_id, published_at } = await findApp(token, 'workspace_id, published_at');
  const [joined, role] = await Promise.all([
    supabaseAdmin.from('app_users').select('user_id').eq('workspace_id', workspace_id).eq('user_id', userId).maybeSingle(),
    getRole(workspace_id, userId),
  ]);
  if (!ok(joined)) throw fail(403, 'Join this app first');
  return { workspaceId: workspace_id, admin: canEdit(role), published_at };
}

const nameOf = (profile) => profile?.display_name || 'Someone';

export const getApp = handler(async (req) => {
  const app = await findApp(req.params.token, 'workspace_id, entry, files, published_at, workspaces(name, description, owner_id)');
  const { workspace_id: id, workspaces: workspace } = app;
  const [role, joined, people] = await Promise.all([
    getRole(id, req.user.id),
    supabaseAdmin.from('app_users').select('user_id').eq('workspace_id', id).eq('user_id', req.user.id).maybeSingle(),
    supabaseAdmin.from('profiles').select('id, display_name').in('id', [req.user.id, workspace.owner_id]),
  ]);
  const person = (userId) => nameOf(ok(people).find((p) => p.id === userId));
  const isIn = !!ok(joined) || !!role; // the people who build it don't need to ask to join
  if (isIn) {
    ok(await supabaseAdmin.from('app_users').upsert({ workspace_id: id, user_id: req.user.id, last_used_at: new Date().toISOString() }));
  }
  return {
    name: workspace.name,
    description: workspace.description,
    owner: person(workspace.owner_id),
    joined: isIn,
    me: { id: req.user.id, name: person(req.user.id), admin: canEdit(role) },
    ...(isIn && { entry: app.entry, files: app.files, published_at: app.published_at }),
    ...(canEdit(role) && { workspaceId: id }),
  };
});

export const joinApp = handler(async (req) => {
  const { workspace_id } = await findApp(req.params.token);
  ok(await supabaseAdmin.from('app_users').upsert({ workspace_id, user_id: req.user.id, last_used_at: new Date().toISOString() }));
  return { joined: true };
});

// ---------- Shared data ----------

// What a record looks like to an app
const shape = (r) => ({
  id: r.id, collection: r.collection, data: r.data, version: r.version, by: r.created_by, byName: nameOf(r.profiles), at: r.created_at,
});

// Everyone in the app can read everything and add to it. People change or remove only what they
// added; the workspace's owner and editors can change anything. Collections named "admin-…" can
// only be written by the owner and editors.
export function writeError({ collection, admin, createdBy, userId }) {
  if (admin) return null;
  if (collection.startsWith('admin-')) return 'Only the people who run this app can do that';
  if (createdBy !== undefined && createdBy !== userId) return 'You can only change what you added';
  return null;
}

export function dataError(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'A record must be an object, like { name: "Ada" }';
  const json = JSON.stringify(data);
  if (json.length > MAX_RECORD_CHARS) return 'That record is too large (10,000 characters at most)';
  if (json.includes('\\u0000')) return "Records can't contain null characters"; // Postgres refuses them in JSON
  return null;
}

// ponytail: in-memory and per process, like the run limiter; move to Upstash with more than one server
const recentWrites = new Map(); // userId -> times of writes in the last minute
export function writeLimit(userId, now = Date.now()) {
  const times = (recentWrites.get(userId) || []).filter((t) => now - t < 60_000);
  if (times.length >= WRITES_PER_MINUTE) return 'Too many changes, try again in a minute';
  recentWrites.set(userId, [...times, now]);
  return null;
}

async function openForWriting(req) {
  const limited = writeLimit(req.user.id);
  if (limited) throw fail(429, limited);
  return openApp(req.params.token, req.user.id);
}

// ponytail: the whole app's data at once, capped at MAX_RECORDS; load per collection if apps outgrow it
export const listRecords = handler(async (req) => {
  const { workspaceId } = await openApp(req.params.token, req.user.id);
  const rows = [];
  for (let from = 0; from < MAX_RECORDS; from += PAGE) {
    const page = ok(await supabaseAdmin.from('app_records').select(RECORD).eq('workspace_id', workspaceId)
      .order('created_at').order('id').range(from, from + PAGE - 1));
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows.map(shape);
});

export const addRecord = handler(async (req) => {
  const { workspaceId, admin } = await openForWriting(req);
  const { collection, data } = req.body;
  if (typeof collection !== 'string' || !COLLECTION_RE.test(collection)) {
    throw fail(400, 'Collection names use lowercase letters, numbers, - and _, and start with a letter');
  }
  const refused = writeError({ collection, admin });
  if (refused) throw fail(403, refused);
  const invalid = dataError(data);
  if (invalid) throw fail(400, invalid);
  const { count, error } = await supabaseAdmin.from('app_records').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId);
  if (error) throw error;
  if (count >= MAX_RECORDS) throw fail(403, `This app is full (${MAX_RECORDS} records). Remove some old ones first.`);

  const record = shape(ok(await supabaseAdmin.from('app_records')
    .insert({ workspace_id: workspaceId, collection, data, created_by: req.user.id }).select(RECORD).single()));
  send(workspaceId, 'app:record', record);
  return record;
});

async function recordToChange(req) {
  const { workspaceId, admin } = await openForWriting(req);
  const find = async () => {
    const row = /^[0-9a-f-]{36}$/i.test(req.params.id)
      ? ok(await supabaseAdmin.from('app_records').select(RECORD).eq('id', req.params.id).eq('workspace_id', workspaceId).maybeSingle())
      : null;
    if (!row) throw fail(404, 'That was already removed');
    return row;
  };
  const row = await find();
  const refused = writeError({ collection: row.collection, admin, createdBy: row.created_by, userId: req.user.id });
  if (refused) throw fail(403, refused);
  return { workspaceId, row, find };
}

// Changes only the fields sent. If someone else changed the record meanwhile, redo it on their version.
export const updateRecord = handler(async (req) => {
  const target = await recordToChange(req);
  const patchError = dataError(req.body.data);
  if (patchError) throw fail(400, patchError);
  let { row } = target;
  for (let tries = 0; tries < 5; tries++) {
    const data = { ...row.data, ...req.body.data };
    const invalid = dataError(data);
    if (invalid) throw fail(400, invalid);
    const [saved] = ok(await supabaseAdmin.from('app_records').update({ data, version: row.version + 1 })
      .eq('id', row.id).eq('version', row.version).select(RECORD));
    if (saved) {
      send(target.workspaceId, 'app:record', shape(saved));
      return shape(saved);
    }
    row = await target.find();
  }
  throw fail(409, 'Others are changing this right now. Try again.');
});

export const removeRecord = handler(async (req) => {
  const { workspaceId, row } = await recordToChange(req);
  ok(await supabaseAdmin.from('app_records').delete().eq('id', row.id));
  send(workspaceId, 'app:removed', { id: row.id });
  return { id: row.id };
});

// ---------- Live updates ----------

// Call after initCollab: it reuses the sockets that check signed in
export function initApps(server) {
  io = server;
  io.on('connection', (socket) => {
    socket.on('app:join', async ({ token } = {}, ack) => {
      const reply = (payload) => typeof ack === 'function' && ack(payload);
      if (socket.data.spectating) return reply({ error: 'Sign in to use this app' });
      try {
        const { workspaceId, published_at } = await openApp(token, socket.data.user.id);
        socket.join(room(workspaceId));
        reply({ published_at });
      } catch (error) {
        reply({ error: error.message, status: error.status || 500 });
      }
    });
  });
}
