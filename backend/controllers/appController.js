// Group apps: a workspace's web page, published at its own link, with data everyone in it shares.
// People who use an app sign in and join it. They don't become workspace members, so they never
// see the workspace's chat, tasks or people.
import { randomBytes } from 'node:crypto';
import { supabaseAdmin } from '../config/supabase.js';
import { getRole, canEdit } from '../services/access.js';
import { logActivity, notifyAll, sendEmail } from '../services/events.js';
import { minuteLimit } from '../services/rateLimit.js';
import { readTree, createWithFiles, quotaError } from './workspaceController.js';

const MAX_APP_BYTES = 1_000_000;
const MAX_RECORDS = 5000;
const MAX_RECORD_CHARS = 10_000;
const WRITES_PER_MINUTE = 120;
const KEEP_VERSIONS = 10;
const NOTICES_PER_DAY = 5;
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
  const people = () => supabaseAdmin.from('app_users').select('user_id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('blocked', false);
  const [app, all, active] = await Promise.all([
    supabaseAdmin.from('apps').select('token, published_at, copyable, version_id').eq('workspace_id', workspaceId).maybeSingle(),
    people(),
    people().gte('last_used_at', week),
  ]);
  const { token = null, published_at = null, copyable = false, version_id = null } = ok(app) || {};
  return { token, published_at, copyable, version_id, people: all.count ?? 0, active: active.count ?? 0 };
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
  const old = ok(await supabaseAdmin.from('apps').select('token, entry, files, version_id, suspended, published_by, published_at').eq('workspace_id', id).maybeSingle());
  const live = old?.token;
  if (old?.suspended) throw fail(403, 'This app was taken down after a report, so it can\'t be published');
  if (!live && role !== 'owner') throw fail(403, 'Only the owner can publish the app for the first time');

  const { files } = await readTree(id);
  const web = files.filter((f) => !f.is_folder && /\.(html?|css|m?js)$/i.test(f.path));
  const entry = pickEntry(web.map((f) => f.path));
  if (!entry) throw fail(400, 'Add an index.html file first. That page becomes the app.');
  if (web.reduce((n, f) => n + f.content.length, 0) > MAX_APP_BYTES) throw fail(413, 'The app is too large. Keep its HTML, CSS and JavaScript under 1 MB.');

  const appFiles = Object.fromEntries(web.map((f) => [f.path, f.content]));
  const saveVersion = async (row) => ok(await supabaseAdmin.from('app_versions').insert({ workspace_id: id, ...row }).select('id').single()).id;
  // Published before versions existed: keep that one too, so this update can be undone
  if (old && !old.version_id) await saveVersion({ entry: old.entry, files: old.files, published_by: old.published_by, published_at: old.published_at });
  const published_at = new Date().toISOString();
  const note = String(req.body?.note || '').trim().slice(0, 200) || null;
  const version_id = await saveVersion({ entry, files: appFiles, note, published_by: req.user.id, published_at });
  ok(await supabaseAdmin.from('apps').upsert({
    workspace_id: id, token: live || randomBytes(18).toString('base64url'), entry, files: appFiles, version_id, published_by: req.user.id, published_at,
  }));
  const older = ok(await supabaseAdmin.from('app_versions').select('id').eq('workspace_id', id).order('published_at', { ascending: false }).range(KEEP_VERSIONS, KEEP_VERSIONS + 50));
  if (older.length) await supabaseAdmin.from('app_versions').delete().in('id', older.map((v) => v.id));
  await logActivity(id, req.user.id, live ? 'app_updated' : 'app_on');
  send(id, 'app:published', { published_at });
  return appStatus(id);
});

export const listVersions = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, canEdit, 'Only editors can manage the app');
  const rows = ok(await supabaseAdmin.from('app_versions').select('id, note, published_at, profiles(display_name)')
    .eq('workspace_id', id).order('published_at', { ascending: false }).limit(KEEP_VERSIONS));
  return rows.map(({ profiles, ...v }) => ({ ...v, by: nameOf(profiles) }));
});

// Puts an earlier version back at the same link. The workspace's own files and the app's data don't change.
export const restoreAppVersion = handler(async (req) => {
  const { id, versionId } = req.params;
  await requireRole(id, req.user.id, canEdit, 'Only editors can manage the app');
  const version = UUID_RE.test(versionId)
    ? ok(await supabaseAdmin.from('app_versions').select('id, entry, files').eq('id', versionId).eq('workspace_id', id).maybeSingle())
    : null;
  if (!version) throw fail(404, 'That version is gone');
  const published_at = new Date().toISOString();
  ok(await supabaseAdmin.from('apps').update({ entry: version.entry, files: version.files, version_id: version.id, published_by: req.user.id, published_at }).eq('workspace_id', id));
  await logActivity(id, req.user.id, 'app_rollback');
  send(id, 'app:published', { published_at });
  return appStatus(id);
});

// Let people start their own copy of the app (its code, never its data)
export const setAppOptions = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, (r) => r === 'owner', 'Only the owner can change this');
  ok(await supabaseAdmin.from('apps').update({ copyable: req.body.copyable === true }).eq('workspace_id', id));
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

// ---------- Running an app: its people, data and notices (editors) ----------

export const listPeople = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, canEdit, 'Only editors can see who uses the app');
  const [people, team] = await Promise.all([
    supabaseAdmin.from('app_users').select('user_id, joined_at, last_used_at, blocked, profiles(display_name, avatar_url)')
      .eq('workspace_id', id).order('last_used_at', { ascending: false }).limit(PAGE),
    supabaseAdmin.from('workspace_members').select('user_id').eq('workspace_id', id),
  ]);
  const members = new Set(ok(team).map((m) => m.user_id));
  return ok(people).map(({ profiles, ...p }) => ({ ...p, name: nameOf(profiles), avatar_url: profiles?.avatar_url ?? null, team: members.has(p.user_id) }));
});

// { blocked: true } removes someone, now and from now on; false lets them join again.
// { removeData: true } also deletes everything they added.
export const setPerson = handler(async (req) => {
  const { id, userId } = req.params;
  await requireRole(id, req.user.id, canEdit, 'Only editors can manage people');
  if (await getRole(id, userId)) throw fail(400, 'They work on this app. Remove them from the workspace instead.');
  const blocked = req.body.blocked === true;
  const rows = ok(await supabaseAdmin.from('app_users').update({ blocked }).eq('workspace_id', id).eq('user_id', userId).select('user_id'));
  if (!rows.length) throw fail(404, "They don't use this app");
  if (blocked) {
    for (const s of (await io?.in(room(id)).fetchSockets()) || []) {
      if (s.data.user.id !== userId) continue;
      s.emit('app:off', { message: REMOVED });
      s.leave(room(id));
    }
    if (req.body.removeData === true) {
      ok(await supabaseAdmin.from('app_records').delete().eq('workspace_id', id).eq('created_by', userId));
      send(id, 'app:reload', {});
    }
    await logActivity(id, req.user.id, 'app_person_removed');
  }
  return { blocked };
});

export const listAllRecords = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, canEdit, "Only editors can see the app's data");
  return (await allRecords(id)).map(shape);
});

// Empties one collection, or everything
export const clearRecords = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, (r) => r === 'owner', "Only the owner can delete the app's data");
  let q = supabaseAdmin.from('app_records').delete().eq('workspace_id', id);
  if (req.query.collection) q = q.eq('collection', String(req.query.collection));
  ok(await q);
  await logActivity(id, req.user.id, 'app_data_cleared', { collection: req.query.collection || null });
  send(id, 'app:reload', {});
  return { cleared: true };
});

// A short message to everyone who uses the app, in their notifications
export const announce = handler(async (req) => {
  const { id } = req.params;
  await requireRole(id, req.user.id, canEdit, 'Only editors can message everyone');
  const text = String(req.body.text || '').trim();
  if (!text || text.length > 200) throw fail(400, 'Write a message of up to 200 characters');
  const app = ok(await supabaseAdmin.from('apps').select('token, workspaces(name)').eq('workspace_id', id).maybeSingle());
  if (!app?.token) throw fail(400, 'Publish the app first');
  const { count } = await supabaseAdmin.from('activity').select('id', { count: 'exact', head: true })
    .eq('workspace_id', id).eq('action', 'app_notice').gte('created_at', new Date(Date.now() - 86_400_000).toISOString());
  if (count >= NOTICES_PER_DAY) throw fail(429, `You can send ${NOTICES_PER_DAY} messages a day. Try again tomorrow.`);
  const to = (await listeners(id)).filter((userId) => userId !== req.user.id);
  await logActivity(id, req.user.id, 'app_notice'); // first: it's what the daily limit counts
  await notifyAll(to, { actorId: req.user.id, workspaceId: id, type: 'app', body: `${app.workspaces.name}: ${text}`, link: `/a/${app.token}` });
  return { sent: to.length };
});

// People who want to hear from this app
export async function listeners(workspaceId) {
  const rows = ok(await supabaseAdmin.from('app_users').select('user_id').eq('workspace_id', workspaceId).eq('blocked', false).eq('muted', false));
  return rows.map((r) => r.user_id);
}

// ---------- Using an app (anyone signed in who has the link) ----------

const REMOVED = 'You were removed from this app';
const UUID_RE = /^[0-9a-f-]{36}$/i;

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
    supabaseAdmin.from('app_users').select('blocked').eq('workspace_id', workspace_id).eq('user_id', userId).maybeSingle(),
    getRole(workspace_id, userId),
  ]);
  if (!ok(joined) && !role) throw fail(403, 'Join this app first');
  if (joined.data?.blocked && !role) throw fail(403, REMOVED);
  return { workspaceId: workspace_id, admin: canEdit(role), published_at };
}

const nameOf = (profile) => profile?.display_name || 'Someone';

export const getApp = handler(async (req) => {
  const app = await findApp(req.params.token, 'workspace_id, entry, files, published_at, copyable, workspaces(name, description, owner_id)');
  const { workspace_id: id, workspaces: workspace } = app;
  const [role, joined, people] = await Promise.all([
    getRole(id, req.user.id),
    supabaseAdmin.from('app_users').select('blocked, muted').eq('workspace_id', id).eq('user_id', req.user.id).maybeSingle(),
    supabaseAdmin.from('profiles').select('id, display_name').in('id', [req.user.id, workspace.owner_id]),
  ]);
  const person = (userId) => nameOf(ok(people).find((p) => p.id === userId));
  if (ok(joined)?.blocked && !role) throw fail(403, REMOVED);
  const isIn = !!joined.data || !!role; // the people who build it don't need to ask to join
  if (isIn) {
    ok(await supabaseAdmin.from('app_users').upsert({ workspace_id: id, user_id: req.user.id, last_used_at: new Date().toISOString() }));
  }
  return {
    name: workspace.name,
    description: workspace.description,
    owner: person(workspace.owner_id),
    joined: isIn,
    copyable: app.copyable,
    muted: !!joined.data?.muted,
    me: { id: req.user.id, name: person(req.user.id), admin: canEdit(role) },
    ...(isIn && { entry: app.entry, files: app.files, published_at: app.published_at }),
    ...(canEdit(role) && { workspaceId: id }),
  };
});

export const joinApp = handler(async (req) => {
  const { workspace_id } = await findApp(req.params.token);
  const before = ok(await supabaseAdmin.from('app_users').select('blocked').eq('workspace_id', workspace_id).eq('user_id', req.user.id).maybeSingle());
  if (before?.blocked) throw fail(403, REMOVED);
  ok(await supabaseAdmin.from('app_users').upsert({ workspace_id, user_id: req.user.id, last_used_at: new Date().toISOString() }));
  return { joined: true };
});

// Stop using it. What they added stays, as it would in any shared list.
export const leaveApp = handler(async (req) => {
  const { workspaceId } = await openApp(req.params.token, req.user.id);
  ok(await supabaseAdmin.from('app_users').delete().eq('workspace_id', workspaceId).eq('user_id', req.user.id));
  return { joined: false };
});

export const muteApp = handler(async (req) => {
  const { workspaceId } = await openApp(req.params.token, req.user.id);
  const muted = req.body.muted === true;
  ok(await supabaseAdmin.from('app_users').update({ muted }).eq('workspace_id', workspaceId).eq('user_id', req.user.id));
  return { muted };
});

const reportLimit = minuteLimit(3, 'Too many reports, try again in a minute');
export const reportApp = handler(async (req) => {
  const { workspace_id } = await findApp(req.params.token);
  const reason = String(req.body.reason || '').trim().slice(0, 1000);
  if (!reason) throw fail(400, "Say what's wrong with it");
  const limited = reportLimit(req.user.id);
  if (limited) throw fail(429, limited);
  ok(await supabaseAdmin.from('app_reports').insert({ workspace_id, user_id: req.user.id, reason }));
  if (process.env.REPORTS_EMAIL) {
    await sendEmail({ to: process.env.REPORTS_EMAIL, subject: 'An app was reported on DevSync', text: `Workspace ${workspace_id}:\n\n${reason}` });
  }
  return { reported: true };
});

// A new workspace with the app's code and none of its data, when its owner allows it
export const copyApp = handler(async (req) => {
  const app = await findApp(req.params.token, 'files, copyable, workspaces(name, description)');
  if (!app.copyable) throw fail(403, "This app's owner doesn't let people copy it");
  const quota = await quotaError(req.user.id);
  if (quota) throw fail(403, quota);
  const languages = { html: 'html', htm: 'html', css: 'css', js: 'javascript', mjs: 'javascript' };
  const { id } = await createWithFiles(
    req.user.id,
    { name: app.workspaces.name, description: app.workspaces.description, default_language: 'html' },
    Object.entries(app.files).map(([path, content]) => ({ path, content, language: languages[path.split('.').pop().toLowerCase()] })),
  );
  return { id };
});

// Dashboard: the apps this person uses, most recent first
export const myApps = handler(async (req) => {
  const mine = ok(await supabaseAdmin.from('app_users').select('workspace_id, last_used_at').eq('user_id', req.user.id).eq('blocked', false)
    .order('last_used_at', { ascending: false }).limit(50));
  if (!mine.length) return [];
  const apps = ok(await supabaseAdmin.from('apps').select('workspace_id, token, workspaces(name, description)').in('workspace_id', mine.map((m) => m.workspace_id)));
  return mine.flatMap((m) => {
    const app = apps.find((a) => a.workspace_id === m.workspace_id);
    return app?.token ? [{ ...m, token: app.token, name: app.workspaces.name, description: app.workspaces.description }] : [];
  });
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

// When a record's reminder is for, or null. Only admin collections count: otherwise anyone in an
// app could send notifications to everyone else.
export function remindAt(collection, data) {
  if (!collection.startsWith('admin-') || typeof data.remind?.at !== 'string') return null;
  const time = Date.parse(data.remind.at);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

export const writeLimit = minuteLimit(WRITES_PER_MINUTE, 'Too many changes, try again in a minute');

async function openForWriting(req) {
  const limited = writeLimit(req.user.id);
  if (limited) throw fail(429, limited);
  return openApp(req.params.token, req.user.id);
}

// ponytail: the whole app's data at once, capped at MAX_RECORDS; load per collection if apps outgrow it
export async function allRecords(workspaceId, collection) {
  const rows = [];
  for (let from = 0; from < MAX_RECORDS; from += PAGE) {
    let q = supabaseAdmin.from('app_records').select(RECORD).eq('workspace_id', workspaceId);
    if (collection) q = q.eq('collection', collection);
    const page = ok(await q.order('created_at').order('id').range(from, from + PAGE - 1));
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

export const listRecords = handler(async (req) => {
  const { workspaceId } = await openApp(req.params.token, req.user.id);
  return (await allRecords(workspaceId)).map(shape);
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
    .insert({ workspace_id: workspaceId, collection, data, created_by: req.user.id, remind_at: remindAt(collection, data) }).select(RECORD).single()));
  send(workspaceId, 'app:record', record);
  return record;
});

async function recordToChange(req) {
  const { workspaceId, admin } = await openForWriting(req);
  const find = async () => {
    const row = UUID_RE.test(req.params.id)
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
    const remind_at = remindAt(row.collection, data);
    const moved = remind_at !== remindAt(row.collection, row.data); // a new time means new reminders
    const [saved] = ok(await supabaseAdmin.from('app_records').update({ data, version: row.version + 1, ...(moved && { remind_at, reminded: 0 }) })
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
