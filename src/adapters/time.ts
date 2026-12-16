/** New York wall-clock helpers. Built on Intl so daylight saving is always right. */
const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function parts(d: Date): Record<string, string> {
  return Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
}

/** The New York calendar date (YYYY-MM-DD) of an instant. */
export function newYorkDate(at: Date | string): string {
  const p = parts(typeof at === "string" ? new Date(at) : at);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Turns a New York date and HH:MM wall-clock time into a UTC ISO string. */
export function newYorkToIso(date: string, time: string): string {
  const wanted = Date.parse(`${date}T${time.length === 5 ? time : `${time.slice(0, 2)}:${time.slice(2, 4)}`}:00Z`);
  if (Number.isNaN(wanted)) throw new Error(`Not a date and time: ${date} ${time}`);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(guess));
    const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
    guess += wanted - shown;
  }
  return new Date(guess).toISOString();
}
