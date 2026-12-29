// The "Club events app" template: a small group app (see lib/appRuntime.js) that works as it is and
// shows how to build another one.

const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Club events</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main>
      <h1>Club events</h1>

      <details id="new-event" hidden>
        <summary>Add an event</summary>
        <form id="event-form">
          <label>Name <input name="title" required maxlength="80" /></label>
          <label>When <input name="when" type="datetime-local" required /></label>
          <label>Where <input name="place" maxlength="80" /></label>
          <label>Seats (leave empty for no limit) <input name="seats" type="number" min="1" max="1000" /></label>
          <button>Add event</button>
        </form>
      </details>

      <section id="upcoming" aria-label="Upcoming events"><p class="muted">Loading…</p></section>

      <details id="past-events" hidden>
        <summary>Past events</summary>
        <section id="past"></section>
      </details>
    </main>
    <script src="app.js"></script>
  </body>
</html>
`;

// Shared by every app template (lib/groupApps.js)
export const css = `:root {
  --page: #ffffff;
  --text: #000000;
  --muted: #57606a;
  --line: #e5e7eb;
  --edge: #d2d9d4;
  --brand: #08872b;
  color-scheme: light;
}
/* DevSync sets this when the person uses dark mode */
:root[data-theme='dark'] {
  --page: #0d1110;
  --text: #e6ede9;
  --muted: #9aa6a0;
  --line: #252d2a;
  --edge: #3a4541;
  color-scheme: dark;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: var(--page);
  color: var(--text);
  font: 16px/1.5 system-ui, sans-serif;
}

main { max-width: 640px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 28px; font-weight: 500; margin: 0 0 20px; }
h2 { font-size: 18px; margin: 0; }
p { margin: 4px 0 0; }
.muted { color: var(--muted); font-size: 14px; }

.event, .card, form { border: 1px solid var(--line); border-radius: 8px; padding: 16px; margin-top: 12px; }
.cancelled h2 { text-decoration: line-through; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }

summary { cursor: pointer; padding: 8px 0; font-weight: 500; }
form { display: grid; gap: 12px; }
form label { display: grid; gap: 4px; font-size: 14px; }

input:not([type='checkbox']), select, textarea {
  width: 100%;
  font: inherit;
  padding: 10px 12px;
  background: var(--page);
  color: var(--text);
  border: 1px solid var(--edge);
  border-radius: 6px;
}

button {
  font: inherit;
  font-weight: 500;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid var(--brand);
  border-radius: 6px;
  background: var(--brand);
  color: #ffffff;
  cursor: pointer;
}
button.plain { background: var(--page); border-color: var(--edge); color: var(--text); }
button:disabled { opacity: 0.5; cursor: default; }

ol { margin: 8px 0 0; padding-left: 24px; }
li label { display: flex; align-items: center; gap: 8px; min-height: 36px; }
`;

// The two functions every template's app.js uses
export const HELPERS = `// Makes an element. Text goes in as text, never as HTML, so nobody's input can run as code.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child != null));
  return node;
}

// Runs a change with the button off, so a double tap doesn't do it twice
function button(label, className, action) {
  const node = el('button', { type: 'button', className }, label);
  node.addEventListener('click', async () => {
    node.disabled = true;
    try {
      await action();
    } catch (err) {
      console.error(err.message); // DevSync has already shown the message
    }
    node.disabled = false;
  });
  return node;
}`;

const js = `const me = devsync.me;

// Only the people who run this app can write to a collection whose name starts with "admin-"
const eventsData = devsync.collection('admin-events');
const signupsData = devsync.collection('signups');

let events = [];
let signups = [];
const openLists = new Set(); // events whose list of people is open, kept open when the page redraws

// How DevSync reminds people: everyone in "signups" whose "event" is this event, up to the number
// of seats, a day and an hour before
const reminder = (event) => ({ at: event.when, text: event.title, to: 'signups', field: 'event', first: event.seats });

${HELPERS}

// Everyone signed up for an event, first come first served, one place each
function peopleFor(event) {
  const seen = new Set();
  return signups.filter((s) => s.event === event.id && !seen.has(s.by) && seen.add(s.by));
}

function drawEvent(event) {
  const people = peopleFor(event);
  const seats = event.seats || Infinity;
  const myPlace = people.findIndex((s) => s.by === me.id);
  const past = new Date(event.when) < new Date();
  const when = new Date(event.when).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  const card = el('article', { className: event.cancelled ? 'event cancelled' : 'event' },
    el('h2', {}, event.title),
    el('p', { className: 'muted' }, [when, event.place].filter(Boolean).join(' · ')),
    el('p', {}, event.cancelled ? 'Cancelled' : countText(people.length, seats)),
  );
  if (myPlace >= 0 && !event.cancelled) {
    card.append(el('p', {}, myPlace < seats ? "You're going." : "You're number " + (myPlace - seats + 1) + ' on the waiting list.'));
  }

  const actions = el('div', { className: 'actions' });
  if (!past && !event.cancelled) {
    if (myPlace >= 0) {
      actions.append(button("Can't make it", 'plain', async () => {
        for (const s of signups.filter((x) => x.event === event.id && x.by === me.id)) await signupsData.remove(s.id);
      }));
    } else {
      actions.append(button(people.length < seats ? 'Sign me up' : 'Join the waiting list', '', () => signupsData.add({ event: event.id })));
    }
  }
  if (!past && !event.cancelled && myPlace >= 0) {
    actions.append(button('Add to calendar', 'plain', () => devsync.calendar({ title: event.title, at: event.when, place: event.place })));
  }
  if (me.admin && !past) {
    actions.append(button(event.cancelled ? 'Bring it back' : 'Cancel event', 'plain', () =>
      eventsData.update(event.id, { cancelled: !event.cancelled, remind: event.cancelled ? reminder(event) : null })));
  }
  if (actions.children.length) card.append(actions);
  if (people.length) card.append(drawPeople(event, people, seats));
  return card;
}

function countText(count, seats) {
  if (seats === Infinity) return count + (count === 1 ? ' person going' : ' people going');
  const waiting = Math.max(0, count - seats);
  return Math.min(count, seats) + ' of ' + seats + ' seats taken' + (waiting ? ', ' + waiting + ' waiting' : '');
}

// Who's coming. Admins get a tick box each, for taking attendance.
function drawPeople(event, people, seats) {
  const list = el('ol');
  people.forEach((s, i) => {
    const name = s.byName + (i >= seats ? ' (waiting)' : '');
    if (!me.admin) return list.append(el('li', {}, name));
    const box = el('input', { type: 'checkbox', checked: !!s.attended });
    box.addEventListener('change', () => signupsData.update(s.id, { attended: box.checked }).catch(() => { box.checked = !box.checked; }));
    list.append(el('li', {}, el('label', {}, box, name)));
  });
  const came = people.filter((s) => s.attended).length;
  const details = el('details', { open: openLists.has(event.id) },
    el('summary', {}, me.admin ? "Who's coming (" + came + ' here)' : "Who's coming"), list);
  details.addEventListener('toggle', () => (details.open ? openLists.add(event.id) : openLists.delete(event.id)));
  return details;
}

function draw() {
  const byDate = [...events].sort((a, b) => new Date(a.when) - new Date(b.when));
  const upcoming = byDate.filter((e) => new Date(e.when) >= new Date());
  const past = byDate.filter((e) => new Date(e.when) < new Date()).reverse();
  const nothing = el('p', { className: 'muted' }, me.admin ? 'No events yet. Add the first one above.' : 'No events coming up yet.');
  document.getElementById('upcoming').replaceChildren(...(upcoming.length ? upcoming.map(drawEvent) : [nothing]));
  document.getElementById('past').replaceChildren(...past.map(drawEvent));
  document.getElementById('past-events').hidden = past.length === 0;
}

if (me.admin) document.getElementById('new-event').hidden = false;

document.getElementById('event-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const submit = form.querySelector('button');
  submit.disabled = true;
  try {
    const event = {
      title: form.title.value.trim(),
      when: new Date(form.when.value).toISOString(),
      place: form.place.value.trim(),
      seats: Number(form.seats.value) || null,
    };
    await eventsData.add({ ...event, remind: reminder(event) });
    form.reset();
    document.getElementById('new-event').open = false;
  } catch (err) {
    console.error(err.message);
  }
  submit.disabled = false;
});

// These run now and again every time anyone changes something
eventsData.subscribe((list) => { events = list; draw(); });
signupsData.subscribe((list) => { signups = list; draw(); });
`;

// Goes at the end of every template's README
export const GUIDE = `## Build your own

\`devsync\` is ready to use in any page. Nothing to install.

\`\`\`js
devsync.me; // { id, name, admin }

const notes = devsync.collection('notes');
notes.subscribe((list) => console.log(list)); // now, and after every change by anyone
const note = await notes.add({ text: 'Hello' });
await notes.update(note.id, { text: 'Hello again' }); // changes only these fields
await notes.remove(note.id);
\`\`\`

### Reminders

Put a \`remind\` in a record in an \`admin-\` collection, and DevSync notifies people a day and an hour before:

\`\`\`js
await devsync.collection('admin-events').add({
  title: 'Final',
  remind: { at: '2027-01-15T12:30:00Z', text: 'Final', to: 'signups', field: 'event', first: 20 },
});
\`\`\`

Here everyone with a record in \`signups\` whose \`event\` is this record's id is told, up to the first 20. Use \`people: [ids]\` to name them, or leave both out to tell everyone. Setting \`remind\` to null cancels it.

### Good to know

Every record also has \`id\`, \`by\` (who added it), \`byName\` and \`at\` (when).

- **Everyone in the app can read all of its data.** Don't store anything private.
- People can change or remove only what they added. Admins can change anything.
- Only admins can write to collections whose names start with \`admin-\`.
- The app can't use other websites, so no CDN links, web fonts or outside APIs. Keep its CSS and JavaScript in this workspace.
- Show people's text with \`textContent\`, never \`innerHTML\`, so nobody can slip code into your app.
- \`devsync.dark\` is true in dark mode, and the page gets \`<html data-theme="dark">\` to style with.
- \`devsync.calendar({ title, at, minutes, place })\` offers something for the person's own calendar.
- Up to 5,000 records per app.
`;

const readme = `# Club events

An app for your club: you add events, members sign up and get a reminder a day and an hour before, and you tick off who came.

## Try it, then publish it

1. Open **index.html** and its preview. The preview uses throwaway data, so click anything.
2. Choose **More › Publish as an app** and share the link.
3. Members sign in, press Join, and see every change live.

After changing the code, publish an update. The app's data is kept.

## The people who run it

This workspace's owner and editors are the app's admins: they can add events and take attendance. Everyone else can only sign up.

${GUIDE}`;

export const CLUB_EVENTS = {
  id: 'club-events',
  label: 'Club events app',
  description: 'Members sign up for events and get reminders. Publish it and share one link',
  language: 'html',
  files: [
    { path: 'index.html', language: 'html', content: html },
    { path: 'style.css', language: 'css', content: css },
    { path: 'app.js', language: 'javascript', content: js },
    { path: 'README.md', language: 'markdown', content: readme },
  ],
};
