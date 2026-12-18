import type { Iso, Policy, Session, SessionDate } from "./types";

/**
 * When a rule change starts or ends, read from the email's own words by code, never by the AI.
 * The AI only copies the words; anything it cannot point to in the email is not a date.
 */
export type When =
  | { kind: "now"; quote: string }
  /** A US session date. With `at`, an exact instant on that date; without, the session's open (or close for an end). */
  | { kind: "date"; quote: string; date: SessionDate; at?: Iso }
  /** The first session that opens after the email arrived. */
  | { kind: "next-session"; quote: string }
  /** The first session after the one running or last run when the email arrived. */
  | { kind: "after-close"; quote: string };

export type Parsed = { ok: true; when: When } | { ok: false; question: string };

/** A rule change waiting for, or inside, its own time span. Keyed by the email's message id. */
export interface ScheduledRule {
  id: string; messageId: string; receivedAt: Iso; subject?: string; summary: string;
  changes: Partial<Policy>;
  startsAt: Iso; endsAt: Iso | null;
  /** The words that set the start and end, kept for the record. */
  startQuote: string; endQuote: string;
  status: "pending" | "active" | "ended" | "cancelled";
  activatedAt?: Iso; endedAt?: Iso; cancelledAt?: Iso; cancelReason?: string;
  /** Values to restore at the end, only for fields no later email has changed. */
  revert?: Partial<Policy>;
}

const DAY = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAY_RE = /\b(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|sday|nesday|rsday|urday)?\b/i;
const MONTH_RE = /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/i;

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const addDays = (date: SessionDate, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekdayOf = (date: SessionDate) => new Date(`${date}T12:00:00Z`).getUTCDay();
const valid = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;

function zoned(tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const parts = (t: number) => Object.fromEntries(f.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  return {
    date: (at: Iso | Date) => { const p = parts(new Date(at).getTime()); return `${p.year}-${p.month}-${p.day}`; },
    /** Wall-clock date and time in this zone to a UTC instant. */
    toIso: (date: SessionDate, h: number, m: number) => {
      const wanted = Date.parse(`${date}T${pad(h)}:${pad(m)}:00Z`); let guess = wanted;
      for (let i = 0; i < 2; i++) { const p = parts(guess); guess += wanted - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`); }
      return new Date(guess).toISOString();
    },
    parts,
  };
}
export const NEW_YORK = zoned("America/New_York");
export const INDIA = zoned("Asia/Kolkata");

/** True when `quote` really occurs in `text`, ignoring case, spacing and punctuation at its ends. */
export function quotedFrom(text: string, quote: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
  const q = norm(quote).replace(/^[\s,.;:!-]+|[\s,.;:!-]+$/g, "");
  return !!q && norm(text).includes(q);
}

/**
 * Reads a start or end phrase. `receivedAt` anchors words like "tomorrow" and "Monday"; Karthik writes from India,
 * so calendar words use the Indian date, and a date always means that US session.
 */
export function parseWhen(quote: string, receivedAt: Iso): Parsed {
  const q = quote.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1");
  const ask = (question: string): Parsed => ({ ok: false, question });
  const today = INDIA.date(receivedAt);

  // An exact time needs a time zone: 9 pm in India and in New York are ten and a half hours apart.
  const clock = q.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/) ?? q.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[/-])/);
  const noon = /\bnoon\b/.test(q);
  let time: { h: number; m: number } | null = null;
  if (clock) {
    let h = Number(clock[1]); const m = Number(clock[2] ?? 0); const half = clock[3]?.[0];
    if (half && (h < 1 || h > 12)) return ask(`"${quote.trim()}" is not a time I can read. What time do you mean?`);
    if (half === "p" && h < 12) h += 12; if (half === "a" && h === 12) h = 0;
    time = { h, m };
  } else if (noon) time = { h: 12, m: 0 };
  const zone = /\b(et|est|edt|eastern|new york|ny time|us time)\b/.test(q) ? NEW_YORK : /\b(ist|india|indian)\b/.test(q) ? INDIA : null;
  if (time && !zone) return ask(`You gave a time (${quote.trim()}) without a time zone. Do you mean Indian time (IST) or New York time (ET)?`);

  const withTime = (date: SessionDate): Parsed => ({ ok: true, when: { kind: "date", quote, date, ...(time && zone ? { at: zone.toIso(date, time.h, time.m) } : {}) } });

  if (/\btomorrow\b/.test(q)) return withTime(addDays(today, 1));
  if (/\b(after|from) (today'?s |the )?(close|end of (the )?(day|session))\b|\bend of (today|the day|today'?s session)\b/.test(q)) return { ok: true, when: { kind: "after-close", quote } };
  if (/\b(next|following) (trading )?(session|trading day|market day|day the market opens)\b/.test(q)) return { ok: true, when: { kind: "next-session", quote } };

  // Dates: ISO first, then numbers with slashes, then words.
  let day: number | null = null, month: number | null = null, year: number | null = null;
  const iso = q.match(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/);
  const slash = q.match(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/);
  if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]); }
  else if (slash) {
    const a = Number(slash[1]), b = Number(slash[2]);
    if (slash[3]) year = Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]);
    if (a <= 12 && b <= 12 && a !== b) return ask(`"${slash[0]}" could be read as ${a} ${MONTHS[b - 1]} or ${b} ${MONTHS[a - 1]}. Which date do you mean? Writing the month as a word avoids any doubt.`);
    [day, month] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b];
  } else {
    let mon = q.match(MONTH_RE);
    // "may" is usually the verb; it is a month only next to a day number.
    if (mon?.[1] === "may" && !/\b\d{1,2}(st|nd|rd|th)?\s+(of\s+)?may\b|\bmay\s+\d{1,2}\b/.test(q)) mon = null;
    if (mon) month = MONTHS.findIndex((m) => m.startsWith(mon[1]!.slice(0, 3))) + 1;
    const num = q.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?::|am|pm|a\.m|p\.m|%))/g)?.map((s) => Number(s.replace(/\D/g, ""))).filter((n) => n >= 1 && n <= 31) ?? [];
    const y = q.match(/\b(20\d\d)\b/); if (y) year = Number(y[1]);
    // Ignore the numbers that make up a clock time.
    const clockNums = clock ? [Number(clock[1]), Number(clock[2] ?? -1)] : [];
    const days = num.filter((n) => !clockNums.includes(n));
    if (days.length > 1) return ask(`"${quote.trim()}" contains more than one day number. Which date do you mean?`);
    day = days[0] ?? null;
  }
  const named = q.match(WEEKDAY_RE);
  const weekday = named ? WEEKDAYS.findIndex((w) => w.startsWith(named[1]!.slice(0, 3))) : -1;

  if (day !== null) {
    let date: SessionDate | null = null;
    const [ty, tm] = today.split("-").map(Number) as [number, number];
    if (month !== null && year !== null) date = valid(year, month, day) ? ymd(year, month, day) : null;
    else if (month !== null) {
      // No year: the nearest such date to the email, within half a year either way.
      const options = [ty - 1, ty, ty + 1].filter((yy) => valid(yy, month!, day!)).map((yy) => ymd(yy, month!, day!));
      date = options.sort((a, b) => Math.abs(Date.parse(a) - Date.parse(today)) - Math.abs(Date.parse(b) - Date.parse(today)))[0] ?? null;
    } else {
      // Only a day of the month: its next occurrence from today.
      for (let k = 0; k < 3 && !date; k++) { const m0 = ((tm - 1 + k) % 12) + 1, y0 = ty + Math.floor((tm - 1 + k) / 12); const c = valid(y0, m0, day) ? ymd(y0, m0, day) : null; if (c && c >= today) date = c; }
    }
    if (!date) return ask(`"${quote.trim()}" is not a real date. Which date do you mean?`);
    if (weekday >= 0 && weekdayOf(date) !== weekday) return ask(`You wrote "${quote.trim()}", but ${longDate(date)} is a ${cap(WEEKDAYS[weekdayOf(date)]!)}, not a ${cap(WEEKDAYS[weekday]!)}. Which day do you mean?`);
    return withTime(date);
  }
  if (month !== null) return ask(`"${quote.trim()}" gives a month but no day. Which date do you mean?`);
  if (weekday >= 0) {
    // "From Monday": that weekday's US session on or after today in India.
    let date = today; while (weekdayOf(date) !== weekday) date = addDays(date, 1);
    if (/\bnext\b/.test(q) && date === today) date = addDays(date, 7);
    return withTime(date);
  }
  if (/\b(now|immediately|right away|at once|straight away|with immediate effect|from today|today|this session|today'?s session)\b/.test(q)) {
    return time && zone ? withTime(today) : { ok: true, when: { kind: "now", quote } };
  }
  if (time && zone) return withTime(today);
  return ask(`I could not tell when "${quote.trim()}" is. Please give the date, for example "from the US session of Monday 21 December".`);
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
export const longDate = (date: SessionDate) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** "Mon 21 Dec, 9:30 am ET (8:00 pm IST)". */
export function formatWhen(at: Iso): string {
  const t = (z: typeof NEW_YORK) => { const p = z.parts(Date.parse(at)); const h = Number(p.hour); return `${h % 12 || 12}:${p.minute} ${h < 12 ? "am" : "pm"}`; };
  const nyDate = NEW_YORK.date(at), inDate = INDIA.date(at);
  return `${longDate(nyDate)}, ${t(NEW_YORK)} ET (${inDate === nyDate ? "" : `${longDate(inDate)}, `}${t(INDIA)} IST)`;
}

export type Resolved =
  | { ok: true; at: Iso; session: Session | null; notes: string[]; immediate: boolean }
  | { ok: false; outside: true; why: string } | { ok: false; outside: false; why: string };

interface Ctx { receivedAt: Iso; now: Date; sessions: Session[]; window: Session[] }

/** Puts a start on the exchange calendar: the session's open unless a time was given. */
export function resolveStart(w: When, c: Ctx): Resolved {
  const list = [...c.sessions].sort((a, b) => a.open.localeCompare(b.open));
  const recv = Date.parse(c.receivedAt), now = c.now.getTime(), notes: string[] = [];
  let at: number, session: Session | null;
  if (w.kind === "now") return { ok: true, at: new Date(recv).toISOString(), session: null, notes, immediate: true };
  if (w.kind === "next-session") { session = list.find((s) => Date.parse(s.open) > recv) ?? null; at = session ? Date.parse(session.open) : NaN; }
  else if (w.kind === "after-close") {
    // "Today" is the New York trading day when the email arrived, even before its open.
    const today = NEW_YORK.date(c.receivedAt);
    session = list.find((s) => s.date > today) ?? null; at = session ? Date.parse(session.open) : NaN;
  } else if (w.at) { at = Date.parse(w.at); session = list.find((s) => Date.parse(s.close) > at) ?? null; }
  else {
    session = list.find((s) => s.date >= w.date) ?? null; at = session ? Date.parse(session.open) : NaN;
    if (session && session.date !== w.date) notes.push(`${longDate(w.date)} is not a US trading day, so it starts with the ${longDate(session.date)} session.`);
  }
  const last = c.window.at(-1);
  if (!last || Number.isNaN(at) || at >= Date.parse(last.close)) {
    return { ok: false, outside: true, why: `That is after the pilot's last trading session${last ? `, which closes ${formatWhen(last.close)}` : ""}, so it would never take effect.` };
  }
  const iso = new Date(at).toISOString();
  if (at <= now) {
    if (at < recv) notes.push(`${formatWhen(new Date(at).toISOString())} had already passed when your email arrived, so it applies now.`);
    else notes.push(`It was due to start ${formatWhen(new Date(at).toISOString())}, but your email was only read now, so it applies from now.`);
    return { ok: true, at: new Date(now).toISOString(), session, notes, immediate: true };
  }
  return { ok: true, at: iso, session, notes, immediate: false };
}

/** An end is inclusive of the named day: "until Wednesday" lasts to Wednesday's close. */
export function resolveEnd(w: When, start: Iso, c: Ctx): Resolved {
  const list = [...c.sessions].sort((a, b) => a.open.localeCompare(b.open));
  const recv = Date.parse(c.receivedAt), notes: string[] = [];
  let at: number;
  if (w.kind === "now") {
    // "Today only": to the close of the session running, or about to run, when the email arrived.
    const s = list.find((x) => Date.parse(x.close) > recv); at = s ? Date.parse(s.close) : NaN;
  } else if (w.kind === "next-session" || w.kind === "after-close") {
    const s = list.find((x) => Date.parse(x.close) > recv); at = s ? Date.parse(s.close) : NaN;
  } else if (w.at) at = Date.parse(w.at);
  else { const s = [...list].reverse().find((x) => x.date <= w.date) ?? null; at = s ? Date.parse(s.close) : NaN; }
  if (Number.isNaN(at) || at <= Date.parse(start)) return { ok: false, outside: false, why: `The end you gave (${w.quote.trim()}) is not after the start, ${formatWhen(start)}. When should the change end?` };
  const last = c.window.at(-1);
  if (last && at >= Date.parse(last.close)) { notes.push(`The pilot ends before then, so it lasts to the end of the pilot.`); at = Date.parse(last.close); }
  return { ok: true, at: new Date(at).toISOString(), session: null, notes, immediate: false };
}

/** Pending changes due by `now`, in start order and, for the same start, in the order the emails arrived. */
export function dueToStart(rules: ScheduledRule[], now: Date): ScheduledRule[] {
  return rules.filter((r) => r.status === "pending" && Date.parse(r.startsAt) <= now.getTime())
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.receivedAt.localeCompare(b.receivedAt));
}
export function dueToEnd(rules: ScheduledRule[], now: Date): ScheduledRule[] {
  return rules.filter((r) => r.status === "active" && r.endsAt && Date.parse(r.endsAt) <= now.getTime())
    .sort((a, b) => a.endsAt!.localeCompare(b.endsAt!) || a.receivedAt.localeCompare(b.receivedAt));
}

/**
 * The newest email wins per field. Removes `fields` from earlier pending changes (and from what earlier temporary
 * changes would restore), returning the updated records and a sentence for each one affected.
 */
export function supersede(rules: ScheduledRule[], fields: (keyof Policy)[], by: { messageId: string; receivedAt: Iso }, now: Iso): { updated: ScheduledRule[]; notes: string[] } {
  const updated: ScheduledRule[] = [], notes: string[] = [];
  for (const r of rules) {
    if (r.messageId === by.messageId || r.receivedAt > by.receivedAt) continue;
    if (r.status === "pending") {
      const hit = fields.filter((f) => f in r.changes); if (!hit.length) continue;
      const changes = { ...r.changes }; for (const f of hit) delete changes[f];
      const empty = !Object.keys(changes).length;
      updated.push({ ...r, changes, ...(empty ? { status: "cancelled" as const, cancelledAt: now, cancelReason: "Replaced by a later email." } : {}) });
      notes.push(`Your earlier change due ${formatWhen(r.startsAt)} no longer sets ${hit.join(", ")}${empty ? ", so it is cancelled" : ""}: this email replaces it.`);
    } else if (r.status === "active" && r.revert) {
      const hit = fields.filter((f) => f in r.revert!); if (!hit.length) continue;
      const revert = { ...r.revert }; for (const f of hit) delete revert[f];
      updated.push({ ...r, revert });
      notes.push(`${hit.join(", ")} will no longer go back when your earlier temporary change ends ${formatWhen(r.endsAt!)}.`);
    }
  }
  return { updated, notes };
}

/** Cancels pending changes: all of them, or those that set any of `fields`. */
export function cancelPending(rules: ScheduledRule[], fields: string[], now: Iso): ScheduledRule[] {
  const all = fields.includes("all");
  return rules.filter((r) => r.status === "pending" && (all || fields.some((f) => f in r.changes)))
    .map((r) => ({ ...r, status: "cancelled" as const, cancelledAt: now, cancelReason: "Cancelled by the investment head." }));
}

/** Buys made before a stricter limit starts are sized to it, so they are not bought only to be trimmed. */
export function buyingPolicy(policy: Policy, rules: ScheduledRule[], windowEnd: Iso | null): Policy {
  const caps = rules.filter((r) => r.status === "pending" && typeof r.changes.capPct === "number" && (!windowEnd || r.startsAt < windowEnd)).map((r) => r.changes.capPct as number);
  const cap = Math.min(policy.capPct, ...caps);
  return cap < policy.capPct ? { ...policy, capPct: cap, entryPct: Math.min(policy.entryPct, cap) } : policy;
}
