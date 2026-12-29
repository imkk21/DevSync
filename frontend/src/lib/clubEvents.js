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

const css = `* { box-sizing: border-box; }

body {
  margin: 0;
  background: #ffffff;
  color: #000000;
  font: 16px/1.5 system-ui, sans-serif;
}

main { max-width: 640px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 28px; font-weight: 500; margin: 0 0 20px; }
h2 { font-size: 18px; margin: 0; }
p { margin: 4px 0 0; }
.muted { color: #57606a; font-size: 14px; }

.event, form { border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin-top: 12px; }
.cancelled h2 { text-decoration: line-through; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }

summary { cursor: pointer; padding: 8px 0; font-weight: 500; }
form { display: grid; gap: 12px; }
form label { display: grid; gap: 4px; font-size: 14px; }

input:not([type='checkbox']) {
  width: 100%;
  font: inherit;
  padding: 10px 12px;
  border: 1px solid #d2d9d4;
  border-radius: 6px;
}

button {
  font: inherit;
  font-weight: 500;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid #08872b;
  border-radius: 6px;
  background: #08872b;
  color: #ffffff;
  cursor: pointer;
}
button.plain { background: #ffffff; border-color: #d2d9d4; color: #000000; }
button:disabled { opacity: 0.5; cursor: default; }

ol { margin: 8px 0 0; padding-left: 24px; }
li label { display: flex; align-items: center; gap: 8px; min-height: 36px; }
`;

const js = `const me = devsync.me;

// Only the people who run this app can write to a collection whose name starts with "admin-"
const eventsData = devsync.collection('admin-events');
const signupsData = devsync.collection('signups');

let events = [];
let signups = [];
const openLists = new Set(); // events whose list of people is open, kept open when the page redraws

// Makes an element. Text goes in as text, never as HTML, so nobody's input can run as code.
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
}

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
  if (me.admin && !past) {
    actions.append(button(event.cancelled ? 'Bring it back' : 'Cancel event', 'plain', () => eventsData.update(event.id, { cancelled: !event.cancelled })));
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
    await eventsData.add({
      title: form.title.value.trim(),
      when: new Date(form.when.value).toISOString(),
      place: form.place.value.trim(),
      seats: Number(form.seats.value) || null,
    });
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

const readme = `# Club events

An app for your club: you add events, members sign up, and you tick off who came.

## Try it, then publish it

1. Open **index.html** and its preview. The preview uses throwaway data, so click anything.
2. Choose **More › Publish as an app** and share the link.
3. Members sign in, press Join, and see every change live.

After changing the code, publish an update. The app's data is kept.

## The people who run it

This workspace's owner and editors are the app's admins: they can add events and take attendance. Everyone else can only sign up.

## Build your own

\`devsync\` is ready to use in any page. Nothing to install.

\`\`\`js
devsync.me; // { id, name, admin }

const notes = devsync.collection('notes');
notes.subscribe((list) => console.log(list)); // now, and after every change by anyone
const note = await notes.add({ text: 'Hello' });
await notes.update(note.id, { text: 'Hello again' }); // changes only these fields
await notes.remove(note.id);
\`\`\`

Every record also has \`id\`, \`by\` (who added it), \`byName\` and \`at\` (when).

- **Everyone in the app can read all of its data.** Don't store anything private.
- People can change or remove only what they added. Admins can change anything.
- Only admins can write to collections whose names start with \`admin-\`.
- The app can't use other websites, so no CDN links, web fonts or outside APIs. Keep its CSS and JavaScript in this workspace.
- Show people's text with \`textContent\`, never \`innerHTML\`, so nobody can slip code into your app.
- Up to 5,000 records per app.
`;

export const CLUB_EVENTS = {
  id: 'club-events',
  label: 'Club events app',
  description: 'Members sign up for events. Publish it and share one link',
  language: 'html',
  files: [
    { path: 'index.html', language: 'html', content: html },
    { path: 'style.css', language: 'css', content: css },
    { path: 'app.js', language: 'javascript', content: js },
    { path: 'README.md', language: 'markdown', content: readme },
  ],
};
