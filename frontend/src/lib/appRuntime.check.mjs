// Run: npm run check (in frontend/)
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { appDocument, Records } from './appRuntime.js';
import { buildHtmlPreview, inlineLocalFiles } from './workspaceFiles.js';
import { CLUB_EVENTS } from './clubEvents.js';
import { DUTY_ROTA, GROUP_EXPENSES, NOTICE_BOARD } from './groupApps.js';
import { toCsv } from './appData.js';
import { icsFor } from './calendar.js';
import { qrMatrix } from './qr.js';

// Runs a page's inline scripts the way the frame would; `sent` is what it posts to the page around it
function run(html) {
  const sent = [];
  const listeners = {};
  const parent = { postMessage: (m) => sent.push(structuredClone(m)) };
  const element = () => ({ style: {}, dataset: {}, children: [], append() {}, replaceChildren() {}, addEventListener() {}, setAttribute() {}, querySelector: element });
  const document = { documentElement: element(), getElementById: element, createElement: element };
  const context = vm.createContext({ parent, document, console: { log() {}, info() {}, warn() {}, error() {} }, setTimeout, addEventListener: (type, fn) => (listeners[type] = fn) });
  context.window = context;
  for (const [, code] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(code, context);
  const deliver = (data, source = parent) => listeners.message({ source, data: { devsync: 'app', ...data } });
  return { devsync: context.devsync, document, context, sent, deliver };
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

// Dark mode and the calendar reach the app and the page around it
const dark = run(appDocument('', { id: 'u1', name: 'Ada', admin: false }, true));
assert.equal(dark.devsync.dark, true);
assert.equal(dark.document.documentElement.dataset.theme, 'dark');
dark.devsync.calendar({ title: 'Final', at: '2026-12-01T10:00:00Z' });
await settle();
assert.deepEqual(plain(dark.sent.at(-1).args), { title: 'Final', at: '2026-12-01T10:00:00Z' });
assert.equal(live.devsync.dark, false);
const ics = icsFor({ id: '1', title: 'Final, part 2', starts_at: '2026-12-01T10:00:00Z', place: 'Room 1' }, 'https://x.dev/a/1');
assert.ok(ics.includes('SUMMARY:Final\\, part 2\r\n') && ics.includes('DTEND:20261201T110000Z') && ics.includes('LOCATION:Room 1'));
console.log('ok  apps know about dark mode and can offer calendar entries');

// Every template is complete, and starts without errors
const inlined = (template) => {
  const byPath = Object.fromEntries(template.files.map((f) => [`/${f.path}`, f.content]));
  const html = inlineLocalFiles('/index.html', byPath['/index.html'], (p) => byPath[p]);
  assert.ok(!/<link|<script[^>]*src=/.test(html), `${template.id}: CSS and JS are inlined`);
  assert.ok(template.files.some((f) => f.path === 'README.md'));
  return html;
};
for (const template of [CLUB_EVENTS, NOTICE_BOARD, GROUP_EXPENSES, DUTY_ROTA]) run(appDocument(inlined(template), { id: 'u1', name: 'Ada', admin: true }));
console.log('ok  the app templates are complete and start');

// Shared expenses: nothing is lost to rounding, and paying what you owe settles it
const money = run(appDocument(inlined(GROUP_EXPENSES), { id: 'ada', name: 'Ada', admin: false }));
const split = ['ada', 'bo', 'cy'];
const expense = (id, by, amount) => row(id, { what: 'x', amount, split }, { collection: 'expenses', by, byName: by });
const spent = [expense('e1', 'ada', 1000), expense('e2', 'bo', 200), expense('bad', 'cy', 'lots')];
money.deliver({ records: spent });
await settle();
const due = plain(money.context.transfers());
assert.equal([...money.context.balances().values()].reduce((a, b) => a + b, 0), 0);
assert.deepEqual(due, [{ from: 'cy', to: 'ada', amount: 399 }, { from: 'bo', to: 'ada', amount: 200 }]);
money.deliver({ records: [...spent, ...due.map((d, i) => row(`p${i}`, { to: d.to, amount: d.amount }, { collection: 'payments', by: d.from }))] });
await settle();
assert.deepEqual(plain(money.context.transfers()), []);
console.log('ok  shared expenses add up');

// Spreadsheets: ids become names, and nothing people typed runs as a formula
const event = row('ev1', { title: 'Final' }, { collection: 'admin-events' });
const signups = [row('s1', { event: 'ev1', going: true, score: -5 }, { byName: '=HYPERLINK("http://x")' }), row('s2', { event: 'ev1', note: 'a, "b"' })];
const lines = toCsv(signups, [event, ...signups]).slice(1).split('\r\n');
assert.equal(lines[0], 'Added by,Added at,event,going,score,note');
assert.ok(lines[1].startsWith(`"'=HYPERLINK(""http://x"")",`) && lines[1].endsWith(',Final,yes,-5,'));
assert.ok(lines[2].endsWith(',Final,,,"a, ""b"""'));
console.log('ok  spreadsheets are readable and safe to open');

// QR codes: compared with a known-good encoder in all six sizes when written; this catches changes since
const code = qrMatrix('https://devsyncide.vercel.app/a/UxOE2kwVlkG4x5Gq-eDRiHTS').map((r) => r.map(Number).join('')).join('\n');
assert.equal(createHash('sha256').update(code).digest('hex').slice(0, 16), 'aebef62d7e636ad0');
assert.throws(() => qrMatrix('x'.repeat(107)), /too long/);
console.log('ok  QR codes are unchanged');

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
