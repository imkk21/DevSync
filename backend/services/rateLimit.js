// At most `max` calls a minute per key: returns `message` when over, else counts the call and returns null.
// ponytail: in-memory and per process; move to Upstash (like code runs can) with more than one server
export function minuteLimit(max, message) {
  const recent = new Map(); // key -> times of calls in the last minute
  setInterval(() => {
    for (const [key, times] of recent) if (Date.now() - times.at(-1) >= 60_000) recent.delete(key);
  }, 60_000).unref();
  return (key, now = Date.now()) => {
    const times = (recent.get(key) || []).filter((t) => now - t < 60_000);
    if (times.length >= max) return message;
    recent.set(key, [...times, now]);
    return null;
  };
}
