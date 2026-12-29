// Run: npm run check (in frontend/)
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { appDocument, Records } from './appRuntime.js';
import { buildHtmlPreview, inlineLocalFiles } from './workspaceFiles.js';
import { CLUB_EVENTS } from './clubEvents.js';

// Runs a page's inline scripts the way the frame would; `sent` is what it posts to the page around it
function run(html) {
  const sent = [];
  const listeners = {};
  const parent = { postMessage: (m) => sent.push(structuredClone(m)) };
  const context = vm.createContext({ parent, console: { log() {}, info() {}, warn() {}, error() {} }, setTimeout, addEventListener: (type, fn) => (listeners[type] = fn) });
  context.window = context;
  for (const [, code] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(code, context);
  const deliver = (data, source = parent) => listeners.message({ source, data: { devsync: 'app', ...data } });
  return { devsync: context.devsync, sent, deliver };
}
const settle = () => new Promise((r) => setTimeout(r));
const plain = (v) => JSON.parse(JSON.stringify(v));
const row = (id, data, more) => ({ id, collection: 'notes', data, version: 1, by: 'u1', byName: 'Ada', at: '2026-12-01T10:00:00Z', ...more });

// The policy and the runtime come before anything the app's author wrote, and names can't break out
const page = appDocument('<script>early()</script><!DOCTYPE html><html><head></head></html>', { id: 'u1', name: '</script><script>alert(1)</script>', admin: false });
assert.ok(page.indexOf('Content-Security-Policy') < page.indexOf('window.devsync') && page.indexOf('window.devsync') < page.indexOf('early()'));
assert.equal(page.split('<script>').length, 3, "a person's name can't start a script");
console.log('ok  the app frame is locked down before the app runs');

// Published: data comes from the page around the frame, and only from it
const live = run(appDocument('', { id: 'u1', name: 'Ada', admin: false }));
assert.deepEqual(live.sent, [{ devsync: 'app', op: 'ready' }]);
const seen = [];
const stop = live.devsync.collection('notes').subscribe((list) => seen.push(plain(list)));
live.deliver({ records: [row('evil', {})] }, {});
await settle();
assert.equal(seen.length, 0, 'messages from anywhere else are ignored');
live.deliver({ records: [row('r1', { text: 'hi', by: 'forged' }), row('o1', {}, { collection: 'other' })] });
await settle();
assert.deepEqual(seen, [[{ text: 'hi', id: 'r1', by: 'u1', byName: 'Ada', at: '2026-12-01T10:00:00Z' }]], 'who added it comes from the server');
live.deliver({ records: [], changed: 'other' });
assert.equal(seen.length, 1, 'only told about its own collection');
live.deliver({ records: [], changed: 'notes' });
assert.deepEqual(seen[1], []);
stop();
live.deliver({ records: [row('r2', {})], changed: 'notes' });
assert.equal(seen.length, 2);

const adding = live.devsync.collection('notes').add({ text: 'new', id: 'x', by: 'y' });
const request = live.sent.at(-1);
assert.deepEqual([request.op, request.args], ['add', { collection: 'notes', data: { text: 'new' } }]);
live.deliver({ call: request.call, result: row('r3', { text: 'new' }) });
assert.equal((await adding).id, 'r3');
const failing = live.devsync.collection('notes').remove('r3');
live.deliver({ call: live.sent.at(-1).call, error: 'You can only change what you added' });
await assert.rejects(failing, /only change what you added/);
assert.throws(() => live.devsync.collection('Bad name'), /lowercase/);
console.log('ok  apps get live records, and changes go through the page around them');

// Preview: the same API on throwaway data
const files = Object.fromEntries(CLUB_EVENTS.files.map((f) => [`/${f.path}`, f.content]));
const preview = buildHtmlPreview('/index.html', '<script>devsync.collection("notes")</script>', () => undefined);
const notes = run(preview).devsync.collection('notes');
const added = await notes.add({ text: 'one' });
await notes.update(added.id, { done: true });
assert.deepEqual(plain(await notes.list()).map((r) => [r.text, r.done, r.byName]), [['one', true, 'You']]);
await notes.remove(added.id);
assert.equal((await notes.list()).length, 0);
await assert.rejects(notes.remove(added.id), /already removed/);
assert.ok(!buildHtmlPreview('/index.html', '<h1>Plain page</h1>', () => undefined).includes('Content-Security-Policy'), 'ordinary pages preview as before');
console.log('ok  the preview runs apps on throwaway data');

// The template has no loose ends and its script parses
const club = inlineLocalFiles('/index.html', files['/index.html'], (p) => files[p]);
assert.ok(!/<link|<script[^>]*src=/.test(club), 'CSS and JS are inlined');
for (const [, code] of club.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(code);
console.log('ok  the club events template is complete');

// Records: duplicates, late replies and reloads settle on the newest state
const r = new Records();
assert.equal(r.put(row('a', { n: 1 })), true);
assert.equal(r.put(row('a', { n: 1 })), false, 'the same change twice');
r.put(row('a', { n: 3 }, { version: 3 }));
assert.equal(r.put(row('a', { n: 2 }, { version: 2 })), false, 'an older version arriving late');
r.put(row('b', {}));
r.drop('b');
assert.equal(r.put(row('b', {}, { version: 9 })), false, 'removed stays removed');
r.startLoad();
r.put(row('c', {}, { at: '2026-11-01T10:00:00Z' })); // arrives while the list is loading
r.put(row('d', {}));
r.finishLoad([row('d', { old: true }), row('e', {})]); // the list was read before c existed; a is gone
assert.deepEqual(r.list().map((x) => x.id), ['c', 'd', 'e']);
console.log('ok  records settle on the newest state whatever order changes arrive in');

console.log('\nAll app runtime checks passed');
