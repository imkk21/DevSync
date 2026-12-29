export const endOf = (e) => (e.ends_at ? new Date(e.ends_at) : new Date(new Date(e.starts_at).getTime() + 60 * 60_000));

// A calendar file (.ics) any calendar app can import
export function icsFor(event, url) {
  const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\r\n?|\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DevSync//Events//EN', 'BEGIN:VEVENT',
    `UID:${esc(event.id)}@devsync`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(new Date(event.starts_at))}`, `DTEND:${stamp(endOf(event))}`,
    `SUMMARY:${esc(event.title)}`, ...(event.place ? [`LOCATION:${esc(event.place)}`] : []),
    `DESCRIPTION:${esc(`${event.description || ''}\n\nJoin: ${url}`)}`, `URL:${url}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
