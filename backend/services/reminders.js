// Event reminders: once a minute, people who said they're going get a notification (and an
// email when Resend is set up) 15 minutes before an event starts.
// Group apps get reminders too, a day and an hour before (see sendAppReminders).
// ponytail: a timer in the web process; on a sleeping free host reminders wait until it wakes.
// Move to a scheduled job (Supabase cron, Render cron) if that matters.
import { supabaseAdmin } from '../config/supabase.js';
import { notify, notifyAll, sendEmail, appUrl } from './events.js';
import { allRecords, listeners } from '../controllers/appController.js';

const EVERY = 60_000;
const AHEAD = 15 * 60_000;
const HOUR = 60 * 60_000;

async function sendDue() {
  const now = Date.now();
  const { data: due, error } = await supabaseAdmin
    .from('events')
    .select('id, workspace_id, title, starts_at')
    .eq('reminded', false)
    .lte('starts_at', new Date(now + AHEAD).toISOString())
    .gte('starts_at', new Date(now - 5 * 60_000).toISOString());
  if (error || !due?.length) return;

  for (const event of due) {
    // Claim it first so two server instances never both send it
    const { data: claimed } = await supabaseAdmin.from('events').update({ reminded: true }).eq('id', event.id).eq('reminded', false).select('id');
    if (!claimed?.length) continue;
    const { data: going } = await supabaseAdmin.from('event_rsvps').select('user_id, profiles(email)').eq('event_id', event.id);
    const at = new Date(event.starts_at).toUTCString().slice(17, 22);
    const link = `/editor/${event.workspace_id}?view=events`;
    for (const r of going || []) {
      await notify({ userId: r.user_id, workspaceId: event.workspace_id, type: 'event', body: `${event.title} starts soon`, link });
      if (r.profiles?.email) {
        await sendEmail({ to: r.profiles.email, subject: `Starting soon: ${event.title}`, text: `${event.title} starts at ${at} UTC.`, link: appUrl(link) });
      }
    }
  }
}

// ---------- Group apps ----------
// An app asks for reminders by putting this in a record in one of its "admin-…" collections:
//   remind: { at, text, to: 'signups', field: 'event', first: 20 }
// Everyone with a record in `to` whose `field` is this record's id hears about it (the first 20 of
// them). With `people: [ids]` only they do, and with neither, everyone who uses the app does.
// Who that is gets looked up when it's sent, so sign-ups, cancellations and new times all count.

export function remindWho(record, signups, everyone) {
  const { to, field, first, people } = record.data.remind;
  const wants = new Set(everyone); // people who left, were removed or muted the app don't
  if (Array.isArray(people)) return [...new Set(people)].filter((id) => wants.has(id));
  if (!to) return everyone;
  const chosen = [...new Set(signups.filter((r) => r.data[field] === record.id).map((r) => r.created_by))];
  return chosen.slice(0, first > 0 ? first : undefined).filter((id) => wants.has(id));
}

// Relative on purpose: the server doesn't know anyone's time zone
export function inWords(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 55) return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `in ${hours} hour${hours === 1 ? '' : 's'}`;
}

export async function sendAppReminders(now = Date.now()) {
  const { data: due, error } = await supabaseAdmin
    .from('app_records').select('id, workspace_id, data, remind_at, reminded')
    .lt('reminded', 2)
    .gt('remind_at', new Date(now).toISOString())
    .lte('remind_at', new Date(now + 24 * HOUR).toISOString())
    .order('remind_at');
  if (error) throw error;

  for (const record of due) {
    const left = Date.parse(record.remind_at) - now;
    // Something added a few hours ahead skips the day-before one
    const stage = left <= HOUR ? 2 : record.reminded === 0 && left > 20 * HOUR ? 1 : 0;
    if (!stage || !record.data.remind) continue;
    const { data: app } = await supabaseAdmin.from('apps').select('token, workspaces(name)').eq('workspace_id', record.workspace_id).maybeSingle();
    if (!app?.token) continue;
    // Claim it first so two server instances never both send it
    const { data: claimed } = await supabaseAdmin.from('app_records').update({ reminded: stage }).eq('id', record.id).eq('reminded', record.reminded).select('id');
    if (!claimed?.length) continue;
    const { to, text } = record.data.remind;
    const signups = to ? await allRecords(record.workspace_id, String(to)) : [];
    await notifyAll(remindWho(record, signups, await listeners(record.workspace_id)), {
      workspaceId: record.workspace_id, type: 'event', link: `/a/${app.token}`,
      body: `${app.workspaces.name}: ${String(text || 'Reminder').slice(0, 150)} (${inWords(left)})`,
    });
  }
}

setInterval(() => {
  sendDue().catch((err) => console.error('Reminder check failed:', err.message));
  sendAppReminders().catch((err) => console.error('App reminder check failed:', err.message));
}, EVERY).unref();
