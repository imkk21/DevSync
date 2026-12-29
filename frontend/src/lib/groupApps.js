// More group app templates (see lib/clubEvents.js for the first one, which shares its styles and helpers).
import { css, GUIDE, HELPERS } from './clubEvents.js';

const page = (title, body) => `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${title}</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main>
      <h1>${title}</h1>
${body}
    </main>
    <script src="app.js"></script>
  </body>
</html>
`;

const readme = (title, about) => `# ${title}

${about}

## Try it, then publish it

1. Open **index.html** and its preview. The preview uses throwaway data, so click anything.
2. Choose **More › Publish as an app** and share the link.
3. People sign in, press Join, and see every change live.

This workspace's owner and editors are the app's admins. After changing the code, publish an update. The app's data is kept.

${GUIDE}`;

const app = ({ id, label, description, title, about, body, js, styles = '' }) => ({
  id,
  label,
  description,
  language: 'html',
  files: [
    { path: 'index.html', language: 'html', content: page(title, body) },
    { path: 'style.css', language: 'css', content: css + styles },
    { path: 'app.js', language: 'javascript', content: js },
    { path: 'README.md', language: 'markdown', content: readme(title, about) },
  ],
});

// Runs a form's change with its button off, then empties it
const FORM_HELPER = `// Runs a change when a form is sent, then empties the form
function onSend(id, action) {
  const form = document.getElementById(id);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      await action(form);
      form.reset();
      if (form.parentNode.open) form.parentNode.open = false;
    } catch (err) {
      console.error(err.message); // DevSync has already shown the message
    }
    submit.disabled = false;
  });
}`;

// ---------- Notices and polls ----------

export const NOTICE_BOARD = app({
  id: 'notice-board',
  label: 'Notices and polls app',
  description: 'Post updates for your group and let everyone vote',
  title: 'Notice board',
  about: 'You post notices and polls, everyone reads and votes, and results show live. People can change their vote until you close the poll.',
  body: `      <details id="new-notice" hidden>
        <summary>Post a notice</summary>
        <form id="notice-form">
          <label>Title <input name="heading" required maxlength="100" /></label>
          <label>Message <textarea name="text" rows="4" maxlength="2000"></textarea></label>
          <button>Post</button>
        </form>
      </details>
      <details id="new-poll" hidden>
        <summary>Start a poll</summary>
        <form id="poll-form">
          <label>Question <input name="question" required maxlength="150" /></label>
          <label>Choices, one per line <textarea name="options" rows="4" required maxlength="600"></textarea></label>
          <button>Start poll</button>
        </form>
      </details>
      <section id="board" aria-label="Notices and polls"><p class="muted">Loading…</p></section>`,
  styles: `
.card p.text { white-space: pre-wrap; overflow-wrap: anywhere; }
.choice { position: relative; display: flex; justify-content: space-between; width: 100%; margin-top: 8px; overflow: hidden; background: var(--page); border-color: var(--edge); color: var(--text); text-align: left; }
.choice[aria-pressed='true'] { border-color: var(--brand); }
.choice .bar { position: absolute; inset: 0 auto 0 0; background: var(--brand); opacity: 0.15; }
.choice:disabled { opacity: 1; }
`,
  js: `const me = devsync.me;

// Only the people who run this app can write to collections whose names start with "admin-"
const noticesData = devsync.collection('admin-notices');
const pollsData = devsync.collection('admin-polls');
const votesData = devsync.collection('votes');

let notices = [];
let polls = [];
let votes = [];

${HELPERS}

${FORM_HELPER}

const when = (iso) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });

// One vote each: the newest one counts
function votesFor(poll) {
  const byPerson = new Map();
  votes.filter((v) => v.poll === poll.id).forEach((v) => byPerson.set(v.by, v));
  return byPerson;
}

function drawNotice(notice) {
  const card = el('article', { className: 'card' },
    el('h2', {}, (notice.pinned ? '📌 ' : '') + notice.title),
    el('p', { className: 'muted' }, notice.byName + ' · ' + when(notice.at)),
    notice.text ? el('p', { className: 'text' }, notice.text) : null,
  );
  if (me.admin) {
    card.append(el('div', { className: 'actions' },
      button(notice.pinned ? 'Unpin' : 'Pin to top', 'plain', () => noticesData.update(notice.id, { pinned: !notice.pinned })),
      button('Remove', 'plain', () => noticesData.remove(notice.id)),
    ));
  }
  return card;
}

function drawPoll(poll) {
  const all = votesFor(poll);
  const mine = all.get(me.id);
  const card = el('article', { className: 'card' }, el('h2', {}, poll.question));
  poll.options.forEach((option, i) => {
    const count = [...all.values()].filter((v) => v.choice === i).length;
    const choice = button('', 'choice', () => (mine ? votesData.update(mine.id, { choice: i }) : votesData.add({ poll: poll.id, choice: i })));
    const bar = el('span', { className: 'bar' });
    bar.style.width = (all.size ? (count / all.size) * 100 : 0) + '%';
    choice.append(bar, el('span', {}, option), el('span', {}, String(count)));
    choice.setAttribute('aria-pressed', String(!!mine && mine.choice === i));
    choice.disabled = !!poll.closed;
    card.append(choice);
  });
  card.append(el('p', { className: 'muted' }, all.size + (all.size === 1 ? ' vote' : ' votes') + (poll.closed ? ' · closed' : mine ? ' · tap another choice to change yours' : '')));
  if (me.admin) {
    card.append(el('div', { className: 'actions' },
      button(poll.closed ? 'Open again' : 'Close poll', 'plain', () => pollsData.update(poll.id, { closed: !poll.closed })),
      button('Remove', 'plain', () => pollsData.remove(poll.id)),
    ));
  }
  return card;
}

function draw() {
  const items = [
    ...notices.map((n) => ({ at: n.at, pinned: n.pinned, node: () => drawNotice(n) })),
    ...polls.map((p) => ({ at: p.at, pinned: !p.closed, node: () => drawPoll(p) })), // open polls stay on top
  ].sort((a, b) => !!b.pinned - !!a.pinned || new Date(b.at) - new Date(a.at));
  const nothing = el('p', { className: 'muted' }, me.admin ? 'Nothing here yet. Post the first notice above.' : 'Nothing here yet.');
  document.getElementById('board').replaceChildren(...(items.length ? items.map((i) => i.node()) : [nothing]));
}

document.getElementById('new-notice').hidden = !me.admin;
document.getElementById('new-poll').hidden = !me.admin;

onSend('notice-form', (form) => noticesData.add({ title: form.heading.value.trim(), text: form.text.value.trim() }));
onSend('poll-form', (form) => {
  const options = form.options.value.split('\\n').map((line) => line.trim()).filter(Boolean).slice(0, 10);
  if (options.length < 2) {
    alert('Give people at least two choices.');
    throw new Error('Too few choices');
  }
  return pollsData.add({ question: form.question.value.trim(), options });
});

// These run now and again every time anyone changes something
noticesData.subscribe((list) => { notices = list; draw(); });
pollsData.subscribe((list) => { polls = list; draw(); });
votesData.subscribe((list) => { votes = list; draw(); });
`,
});

// ---------- Group expenses ----------

export const GROUP_EXPENSES = app({
  id: 'group-expenses',
  label: 'Group expenses app',
  description: 'Add what you paid, and see who owes whom',
  title: 'Group expenses',
  about: 'Everyone presses "Count me in" and adds what they paid. The app splits each expense equally between the people who were in at the time and works out who should pay whom. It only keeps track: the money itself moves outside the app.',
  body: `      <section id="who"></section>
      <details id="new-expense" hidden>
        <summary>Add an expense</summary>
        <form id="expense-form">
          <label>What for <input name="what" required maxlength="80" /></label>
          <label>Amount you paid <input name="amount" type="number" min="0.01" max="10000000" step="0.01" required /></label>
          <button>Add expense</button>
        </form>
      </details>
      <section id="settle" aria-label="Who owes whom"></section>
      <h2 class="gap">Expenses</h2>
      <section id="expenses"><p class="muted">Loading…</p></section>`,
  styles: `
h2.gap { margin-top: 28px; }
.row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
`,
  js: `const me = devsync.me;

const membersData = devsync.collection('members'); // a record each for everyone who shares the costs
const expensesData = devsync.collection('expenses'); // { what, amount, split: [person ids] }
const paymentsData = devsync.collection('payments'); // { to, amount }: money already handed over

let members = [];
let expenses = [];
let payments = [];

${HELPERS}

${FORM_HELPER}

// Amounts are whole cents or paise, so nothing is lost to rounding
const money = (n) => (n / 100).toLocaleString([], { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const nameOf = (id) => ([...members, ...expenses, ...payments].find((r) => r.by === id) || { byName: 'Someone' }).byName;
const inNow = () => [...new Set(members.map((m) => m.by))];

// What each person has paid minus their share. Above zero: others owe them.
function balances() {
  const total = new Map();
  const add = (id, n) => total.set(id, (total.get(id) || 0) + n);
  expenses.forEach((e) => {
    add(e.by, e.amount);
    const each = Math.floor(e.amount / e.split.length);
    const left = e.amount - each * e.split.length; // the odd cents go to the first few
    e.split.forEach((id, i) => add(id, -each - (i < left ? 1 : 0)));
  });
  payments.forEach((p) => { add(p.by, p.amount); add(p.to, -p.amount); });
  return total;
}

// Who should pay whom: the person who owes most pays the person owed most, until it's even
function transfers() {
  const all = [...balances()];
  const owed = all.filter(([, n]) => n > 0).map(([id, n]) => ({ id, n }));
  const owing = all.filter(([, n]) => n < 0).map(([id, n]) => ({ id, n: -n }));
  const out = [];
  while (owed.length && owing.length) {
    owed.sort((a, b) => b.n - a.n);
    owing.sort((a, b) => b.n - a.n);
    const amount = Math.min(owed[0].n, owing[0].n);
    out.push({ from: owing[0].id, to: owed[0].id, amount });
    owed[0].n -= amount;
    owing[0].n -= amount;
    if (!owed[0].n) owed.shift();
    if (!owing[0].n) owing.shift();
  }
  return out;
}

function draw() {
  const people = inNow();
  const imIn = people.includes(me.id);
  document.getElementById('new-expense').hidden = !imIn;
  document.getElementById('who').replaceChildren(
    el('p', { className: 'muted' }, people.length ? 'Sharing costs: ' + people.map(nameOf).join(', ') : 'Nobody is sharing costs yet.'),
    ...(imIn ? [] : [el('div', { className: 'actions' }, button('Count me in', '', () => membersData.add({ in: true })))]),
  );

  const due = transfers();
  document.getElementById('settle').replaceChildren(...(due.length ? due.map((t) => {
    const card = el('div', { className: 'card' }, el('div', { className: 'row' },
      el('span', {}, (t.from === me.id ? 'You owe ' : nameOf(t.from) + ' owes ') + (t.to === me.id ? 'you' : nameOf(t.to))),
      el('strong', {}, money(t.amount)),
    ));
    if (t.from === me.id) {
      card.append(el('div', { className: 'actions' }, button("I've paid this", 'plain', () => paymentsData.add({ to: t.to, amount: t.amount }))));
    }
    return card;
  }) : [el('p', { className: 'muted' }, expenses.length ? 'Everyone is even.' : '')]));

  const history = [
    ...expenses.map((e) => ({ ...e, data: expensesData, label: e.what, detail: e.byName + ' paid, split between ' + e.split.length })),
    ...payments.map((p) => ({ ...p, data: paymentsData, label: 'Payment', detail: p.byName + ' paid ' + nameOf(p.to) })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  document.getElementById('expenses').replaceChildren(...(history.length ? history.map((h) => el('div', { className: 'card' },
    el('div', { className: 'row' }, el('strong', {}, h.label), el('span', {}, money(h.amount))),
    el('p', { className: 'muted' }, h.detail + ' · ' + new Date(h.at).toLocaleDateString([], { day: 'numeric', month: 'short' })),
    h.by === me.id || me.admin ? el('div', { className: 'actions' }, button('Remove', 'plain', () => h.data.remove(h.id))) : null,
  )) : [el('p', { className: 'muted' }, 'Nothing yet.')]));
}

onSend('expense-form', (form) => expensesData.add({
  what: form.what.value.trim(),
  amount: Math.round(Number(form.amount.value) * 100),
  split: inNow(),
}));

// Skip anything that isn't a real amount, whoever added it
const real = (r) => Number.isInteger(r.amount) && r.amount > 0;
membersData.subscribe((list) => { members = list; draw(); });
expensesData.subscribe((list) => { expenses = list.filter((e) => real(e) && Array.isArray(e.split) && e.split.length); draw(); });
paymentsData.subscribe((list) => { payments = list.filter(real); draw(); });
`,
});

// ---------- Duty rota ----------

export const DUTY_ROTA = app({
  id: 'duty-rota',
  label: 'Duty rota app',
  description: 'Take turns at jobs, with a reminder before each turn',
  title: 'Duty rota',
  about: 'People press "Count me in". You add a job and how many weeks it runs, and the app gives each week to the next person. They get a reminder a day and an hour before their turn and tick it off when it\'s done.',
  body: `      <section id="who"></section>
      <details id="new-duty" hidden>
        <summary>Add a job</summary>
        <form id="duty-form">
          <label>Job <input name="task" required maxlength="80" placeholder="e.g. Clean the club room" /></label>
          <label>First time <input name="when" type="datetime-local" required /></label>
          <label>How many weeks <input name="weeks" type="number" min="1" max="26" value="4" required /></label>
          <button>Add job</button>
        </form>
      </details>
      <section id="duties" aria-label="Coming up"><p class="muted">Loading…</p></section>`,
  styles: `
.mine { border-color: var(--brand); }
.done h2 { text-decoration: line-through; }
`,
  js: `const me = devsync.me;

const membersData = devsync.collection('members'); // a record each for everyone who takes turns
const dutiesData = devsync.collection('admin-duties'); // { task, when, person, name }
const doneData = devsync.collection('done'); // { duty }

let members = [];
let duties = [];
let done = [];

${HELPERS}

${FORM_HELPER}

// Everyone taking turns, once each, in the order they joined
const people = () => [...new Map(members.map((m) => [m.by, m.byName]))].map(([id, name]) => ({ id, name }));

// DevSync reminds just this person, a day and an hour before
const reminder = (duty) => ({ at: duty.when, text: 'Your turn: ' + duty.task, people: [duty.person] });

function drawDuty(duty) {
  const finished = done.find((d) => d.duty === duty.id);
  const mine = duty.person === me.id;
  const date = new Date(duty.when).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const card = el('article', { className: 'card' + (mine ? ' mine' : '') + (finished ? ' done' : '') },
    el('h2', {}, duty.task),
    el('p', { className: 'muted' }, date + ' · ' + (mine ? 'your turn' : duty.name)),
    finished ? el('p', {}, 'Done by ' + finished.byName) : null,
  );
  const actions = el('div', { className: 'actions' });
  if (!finished && (mine || me.admin)) actions.append(button('Mark as done', '', () => doneData.add({ duty: duty.id })));
  if (mine && !finished) actions.append(button('Add to calendar', 'plain', () => devsync.calendar({ title: duty.task, at: duty.when })));
  if (me.admin && !finished) {
    actions.append(button('Give to the next person', 'plain', () => {
      const all = people();
      const next = all[(all.findIndex((p) => p.id === duty.person) + 1) % all.length];
      if (next) return dutiesData.update(duty.id, { person: next.id, name: next.name, remind: reminder({ ...duty, person: next.id }) });
    }));
    actions.append(button('Remove', 'plain', () => dutiesData.remove(duty.id)));
  }
  if (actions.children.length) card.append(actions);
  return card;
}

function draw() {
  const all = people();
  const imIn = all.some((p) => p.id === me.id);
  document.getElementById('who').replaceChildren(
    el('p', { className: 'muted' }, all.length ? 'Taking turns: ' + all.map((p) => p.name).join(', ') : 'Nobody is taking turns yet.'),
    el('div', { className: 'actions' }, imIn
      ? button('Take me off', 'plain', async () => { for (const m of members.filter((x) => x.by === me.id)) await membersData.remove(m.id); })
      : button('Count me in', '', () => membersData.add({ in: true }))),
  );
  document.getElementById('new-duty').hidden = !me.admin || !all.length;

  const yesterday = Date.now() - 86400000;
  const shown = duties.filter((d) => new Date(d.when) > yesterday || !done.some((x) => x.duty === d.id)).sort((a, b) => new Date(a.when) - new Date(b.when));
  const nothing = el('p', { className: 'muted' }, me.admin ? 'No jobs yet. Once someone is taking turns, add one above.' : 'No jobs yet.');
  document.getElementById('duties').replaceChildren(...(shown.length ? shown.map(drawDuty) : [nothing]));
}

onSend('duty-form', async (form) => {
  const all = people();
  const task = form.task.value.trim();
  const first = new Date(form.when.value);
  for (let week = 0; week < Number(form.weeks.value); week++) {
    const date = new Date(first);
    date.setDate(date.getDate() + week * 7); // same clock time even when the clocks change
    const person = all[week % all.length];
    const duty = { task, when: date.toISOString(), person: person.id, name: person.name };
    await dutiesData.add({ ...duty, remind: reminder(duty) });
  }
});

// These run now and again every time anyone changes something
membersData.subscribe((list) => { members = list; draw(); });
dutiesData.subscribe((list) => { duties = list; draw(); });
doneData.subscribe((list) => { done = list; draw(); });
`,
});
