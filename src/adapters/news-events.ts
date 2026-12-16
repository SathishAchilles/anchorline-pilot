import { newYorkDate } from "./time";

/** Decides when two articles describe the same real-world event. */
export interface EventInput { headline: string; tickers: string[]; publishedAt: string; company?: string }

/** First match wins, so the order matters: a results release that also mentions a buyback is still "earnings". */
const CLASSES: [string, RegExp][] = [
  ["earnings-date", /\b(to (report|announce|release|host|hold|discuss)|schedules?|sets? date|will (report|announce|release|host)|date for)\b.*\b(results|earnings|conference call|webcast)\b/],
  ["trial", /\b(phase (1|2|3|i{1,3})[ab]?|clinical trial|topline|top line|(primary|secondary) endpoints?|late stage (trial|study)|pivotal (trial|study))\b/],
  ["recall", /\brecall(s|ed|ing)?\b/],
  ["bankruptcy", /\b(bankruptcy|chapter 11|insolvency)\b/],
  ["merger", /\b(acquir(e|es|ed|ing)|acquisition|merger|merges?|takeover|buyout|take private|to buy|buys|buying|bought by|tender offer)\b/],
  ["guidance", /^(?!.*\b(results|earnings|eps|beats?|miss(es|ed)?)\b).*\b(guidance|outlook|forecast)s?\b/],
  ["analyst", /\b(price targets?|upgraded|upgrades? .*\bto (strong )?(buy|outperform|overweight|hold|neutral)|downgrade[sd]?|initiates? coverage|(overweight|underweight|outperform|underperform|buy|sell|hold|neutral) rating)\b/],
  ["earnings", /\b(earnings|eps|results of operations|(quarter(ly)?|q[1-4]|full year|fiscal|annual|half year) .*\b(results|revenue|profits?|sales|loss|income)|(results|revenue|profits?|sales|loss|income) .*\b(quarter(ly)?|q[1-4]|full year|fiscal)|financial results|(beats?|miss(es)?|tops?) .*\b(estimates|expectations|forecasts?|views?))\b/],
  ["approval", /\b(fda|ema|regulators?|european commission)\b.*\b(approv\w*|clear(s|ed|ance)|authoriz\w*|nod|green light)\b|\b(approv\w*|clearance|nod|green light)\b.*\b(fda|ema|regulators?|european commission)\b/],
  ["split", /\b(stock|share) split\b/],
  ["buyback", /\b(buyback|repurchases?)\b/],
  ["dividend", /\bdividends?\b/],
  ["offering", /\b((public|private|registered|secondary|stock|share|equity|notes?) (direct )?(offering|placement)|prices? .*\boffering|convertible (senior )?notes)\b/],
  ["leadership", /\bleadership (transition|change)s?\b|\b(ceo|cfo|executive) (transition|appointment|succession)s?\b|\b(ceo|cfo|coo|chief \w+ officer|chair(man|woman|person)?|president|departure of directors)\b.*\b(appoint\w*|names?|named|resign\w*|steps? down|stepping down|retir\w*|depart\w*|successor|succeeds?|exits?|leaves?|ouster|ousts?|hires?)\b|\b(appoint\w*|names?|named|resign\w*|steps? down|stepping down|retir\w*|depart\w*|succeeds?|exit|ousts?|hires?)\b.*\b(ceo|cfo|coo|chief \w+ officer|chair(man|woman|person)?|president)\b|\bdeparture of directors\b/],
  ["legal", /\b(lawsuit|sue[sd]?|suing|settle(s|d|ment)?|antitrust|indict\w*|subpoena|doj|investigation|probe|fraud|fined?)\b/],
  ["contract", /\b(contract|(wins?|awarded|awards?|lands?|secures?) .*\b(deal|order|award))\b/],
  ["partnership", /\b(partner(s|ship|ing)?|collaborat\w*|teams? up|joint venture|alliance)\b/],
  ["launch", /\b(launch(es|ed|ing)?|unveil(s|ed|ing)?|introduc(e|es|ed|ing)|debuts?|rolls? out)\b/],
];

/** A company can plausibly have several of these in one day, so the key also carries what the event is about. */
const NEEDS_DETAIL = new Set(["analyst", "contract", "partnership", "launch", "legal", "other"]);

const COMMON = new Set(("a an the and or of for to in on at by with from as is are be its it their his her new that this after over into up down out than more " +
  "inc corp corporation company co ltd llc plc holdings group limited says said announces announce announced announcement reports report reported today " +
  "update updated correction breaking news press release shares share stock stocks million billion bn mn usd us u s percent per will has have had amid via " +
  "wins win won awarded awards award lands secures secured deal contract order launch launches launched unveils unveiled introduces introduced " +
  "partnership partners partner collaboration strategic agreement signs signed drug treatment first major").split(" "));

const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[’']s\b/g, "").replace(/(\d),(?=\d{3})/g, "$1").replace(/[^a-z0-9.$]+/g, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();

const stem = (w: string) => w.length > 4 ? w.replace(/(ies)$/, "y").replace(/([^s])s$/, "$1") : w;

/** AAPL matches "apple" and NVDA matches "nvidia": the ticker's letters appear in order, starting together. */
function looksLikeTicker(word: string, ticker: string): boolean {
  const letters = ticker.toLowerCase().replace(/[^a-z]/g, "").replace(/(.)\1+/g, "$1");
  if (letters.length < 3 || word[0] !== letters[0]) return false;
  let i = 0;
  for (const ch of word) if (ch === letters[i]) i++;
  return i === letters.length;
}

/** Removes a leading "CORRECTION:" style label and the exchange tickers. */
const clean = (h: string) => h.replace(/^\s*(correction|corrected|update\s*\d*|updated|breaking|exclusive)\s*[:\-–—]+\s*/i, "").replace(/\([^)]*:[^)]*\)/g, " ");

export function eventClass(headline: string): string {
  const text = plain(clean(headline));
  return CLASSES.find(([, re]) => re.test(text))?.[0] ?? "other";
}

function words(e: EventInput): Set<string> {
  const own = new Set(plain(e.company ?? "").split(" ").map(stem));
  const tickers = e.tickers.map((t) => t.toLowerCase());
  const out = new Set<string>();
  for (const raw of plain(clean(e.headline)).split(" ")) {
    if (raw.length < 3 || /^[$\d]/.test(raw) || COMMON.has(raw) || tickers.includes(raw)) continue;
    const w = stem(raw);
    if (own.has(w) || e.tickers.some((t) => looksLikeTicker(raw, t))) continue;
    out.add(w);
  }
  return out;
}

function amounts(headline: string): number[] {
  const unit: Record<string, number> = { b: 1e9, m: 1e6, t: 1e12 };
  return [...plain(headline).matchAll(/\$ ?(\d+(?:\.\d+)?) ?(trillion|tn|billion|bn|b|million|mn|mln|m)?\b/g)]
    .map((m) => Number(m[1]) * (m[2] ? unit[m[2][0]!]! : 1)).filter((n) => n >= 1e5);
}

const quarter = (h: string): string | null => {
  const m = plain(h).match(/\b(?:q([1-4])|(first|second|third|fourth) quarter)\b/);
  return m ? m[1] ?? String(["first", "second", "third", "fourth"].indexOf(m[2]!) + 1) : null;
};

/**
 * A text key that is equal for most retellings of one event: ticker, New York date and kind of event.
 * It is deliberately coarse, because two retellings may share no other words.
 */
export function eventKeyFor(e: EventInput): string {
  const kind = eventClass(e.headline);
  const subject = e.tickers[0] ?? (plain(e.company ?? "").replace(/\b(inc|corp|corporation|company|co|ltd|llc|plc|holdings|group|limited)\b/g, "").trim().replace(/ +/g, "-") || "none");
  const base = `${subject}|${newYorkDate(e.publishedAt)}|${kind}`;
  if (!NEEDS_DETAIL.has(kind) && e.tickers.length) return base;
  const sum = kind === "contract" ? amounts(e.headline)[0] : undefined;
  if (sum) return `${base}|${Number(sum.toPrecision(2))}`;
  const detail = [...words(e)].sort((a, b) => b.length - a.length || a.localeCompare(b)).slice(0, e.tickers.length ? 2 : 6).sort();
  return detail.length ? `${base}|${detail.join("+")}` : base;
}

/** Share of the shorter headline's significant words that the other one also has. */
function overlap(a: Set<string>, b: Set<string>): { shared: number; ratio: number } {
  const shared = [...a].filter((w) => b.has(w)).length;
  return { shared, ratio: shared / Math.max(1, Math.min(a.size, b.size)) };
}

const TWO_DAYS = 48 * 3_600_000;

/** Fuzzier than comparing keys: copes with different word choice, share classes and stories either side of midnight. */
export function sameEvent(a: EventInput, b: EventInput): boolean {
  if (Math.abs(Date.parse(a.publishedAt) - Date.parse(b.publishedAt)) > TWO_DAYS) return false;
  if (a.tickers.length || b.tickers.length) {
    if (!a.tickers.some((t) => b.tickers.includes(t))) return false;
  }
  if (eventKeyFor(a) === eventKeyFor(b)) return true;

  const [ka, kb] = [eventClass(a.headline), eventClass(b.headline)];
  const { shared, ratio } = overlap(words(a), words(b));
  if (ka !== kb) return (ka === "other" || kb === "other") && shared >= 3 && ratio >= 0.6;

  const [qa, qb] = [quarter(a.headline), quarter(b.headline)];
  if (qa && qb && qa !== qb) return false;
  const [ma, mb] = [amounts(a.headline), amounts(b.headline)];
  const sameSum = ma.some((x) => mb.some((y) => Math.abs(x - y) <= 0.05 * Math.max(x, y)));
  if (ka !== "earnings" && ma.length && mb.length && !sameSum) return false;
  if (a.tickers.length && !NEEDS_DETAIL.has(ka)) return newYorkDate(a.publishedAt) === newYorkDate(b.publishedAt) || shared >= 1 || sameSum;
  if (sameSum && ka !== "other") return true;
  return ratio >= 0.6 && shared >= (ka === "other" ? 2 : 1);
}

/** Gives every article in one batch that describes the same event the key of the earliest one. */
export function assignEventKeys<T extends EventInput & { eventKey: string }>(articles: T[]): T[] {
  const leaders: T[] = [];
  const keyOf = new Map<T, string>();
  for (const a of [...articles].sort((x, y) => x.publishedAt.localeCompare(y.publishedAt))) {
    const leader = leaders.find((l) => sameEvent(l, a));
    if (!leader) leaders.push(a);
    keyOf.set(a, leader ? keyOf.get(leader)! : eventKeyFor(a));
  }
  return articles.map((a) => ({ ...a, eventKey: keyOf.get(a)! }));
}
