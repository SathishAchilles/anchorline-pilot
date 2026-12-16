import type { Iso, Policy, Session, SessionDate } from "./types";

export interface Window { start: SessionDate; end: SessionDate; sessions: Session[] }
export interface SessionState {
  /** Open: the running session. Post: the one that just ended. Pre and closed: the next one, or null if none is known. */
  session: Session | null;
  state: "pre" | "open" | "post" | "closed";
  /** Whole minutes to the next open, 0 while open, Infinity when no later session is known. */
  minutesToOpen: number;
  /** Whole minutes left (rounded down), 0 unless the market is open. */
  minutesToClose: number;
}

const MINUTE = 60_000;
const ms = (iso: Iso) => Date.parse(iso);
const sorted = (sessions: Session[]) => [...sessions].sort((a, b) => ms(a.open) - ms(b.open));
const easternDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

/** Both ends are included. The exchange calendar decides which days are sessions. */
export function buildWindow(start: SessionDate, end: SessionDate, sessions: Session[]): Window {
  if (start > end) throw new Error(`The window ends (${end}) before it starts (${start}).`);
  const unique = new Map(sessions.filter((s) => s.date >= start && s.date <= end).map((s) => [s.date, s]));
  return { start, end, sessions: sorted([...unique.values()]) };
}

export function currentSession(sessions: Session[], now: Date): SessionState {
  const list = sorted(sessions);
  const t = now.getTime();
  const today = easternDay.format(now);
  const running = list.find((s) => t >= ms(s.open) && t < ms(s.close));
  if (running) return { session: running, state: "open", minutesToOpen: 0, minutesToClose: Math.floor((ms(running.close) - t) / MINUTE) };

  const next = list.find((s) => ms(s.open) > t) ?? null;
  const minutesToOpen = next ? Math.ceil((ms(next.open) - t) / MINUTE) : Infinity;
  const ended = list.find((s) => s.date === today && t >= ms(s.close));
  if (ended) return { session: ended, state: "post", minutesToOpen, minutesToClose: 0 };
  return { session: next, state: next?.date === today ? "pre" : "closed", minutesToOpen, minutesToClose: 0 };
}

/** Last session the hold limit allows, counting the buy day as day 1. Null when it lies beyond the sessions given. */
export function holdLimit(entry: SessionDate, maxHoldSessions: number, sessions: Session[]): SessionDate | null {
  const list = sorted(sessions);
  const from = list.findIndex((s) => s.date >= entry);
  if (from < 0) return null;
  // An entry date that is not itself a session counts from the session before it, which can only shorten the hold.
  const dayOne = list[from]!.date === entry ? from : from - 1;
  const index = dayOne + Math.max(1, Math.floor(maxHoldSessions)) - 1;
  return index < 0 ? entry : (list[index]?.date ?? null);
}

export function deadlineFor(entry: SessionDate, policy: Policy, allSessions: Session[], windowSessions: Session[]): SessionDate {
  const limit = holdLimit(entry, policy.maxHoldSessions, allSessions);
  const last = sorted(windowSessions).at(-1)?.date ?? null;
  if (limit && last) return limit < last ? limit : last;
  return limit ?? last ?? entry;
}

/** The US session a moment belongs to. Only instants are compared, so the reader's time zone never matters. */
export function sessionOf(iso: Iso, sessions: Session[]): SessionDate | null {
  const t = ms(iso);
  if (!Number.isFinite(t)) return null;
  const inside = sessions.find((s) => t >= ms(s.open) && t <= ms(s.close));
  if (inside) return inside.date;
  const day = easternDay.format(new Date(t));
  return sessions.find((s) => s.date === day)?.date ?? null;
}
