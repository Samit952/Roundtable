// A time as you'd say it. The server runs on your computer, so its clock is yours.

const DAY_MS = 24 * 60 * 60_000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "3:40 PM" today, "Tue 3:40 PM" this week, "Tue, Jan 5, 3:40 PM" once the weekday alone could mean another week. A limit's end that nobody knows: null. */
export function whenText(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "its limit resets";
  const d = new Date(iso);
  const days = Math.abs(Math.round((midnight(d) - midnight(now)) / DAY_MS));
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days === 0) return time;
  if (days < 6) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}
