import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";

export interface FeedItem { title: string; link: string; publishedAt: string | null; body: string; issuer: string; language: string }
export interface FilingEntry { accession: string; cik: string; company: string; form: string; items: string[]; indexUrl: string; filedAt: string }

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", reg: "®", trade: "™" };

export function textOf(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n: string) => codePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n: string) => codePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (all, name: string) => ENTITIES[name.toLowerCase()] ?? all)
    .replace(/\s+/g, " ").trim();
}
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ");

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", parseTagValue: false, parseAttributeValue: false, cdataPropName: "#cdata" });

const list = (v: unknown): unknown[] => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]);
const field = (o: unknown, key: string): unknown => (o && typeof o === "object" ? (o as Record<string, unknown>)[key] : undefined);
function str(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (Array.isArray(v)) return str(v[0]);
  if (v && typeof v === "object") return [field(v, "#cdata"), field(v, "#text")].map(str).filter(Boolean).join(" ");
  return "";
}
function iso(raw: string): string | null {
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function xml(source: string): unknown {
  const text = source.replace(/^﻿/, "").trimStart();
  if (!/^<(\?xml|rss|feed|!--)/i.test(text)) throw new Error("The feed did not return XML");
  return parser.parse(text);
}

/** Reads RSS 2.0 and Atom. */
export function parseFeed(source: string): FeedItem[] {
  const doc = xml(source);
  const channel = field(field(doc, "rss"), "channel");
  if (channel) {
    return list(field(channel, "item")).map((i) => ({
      title: textOf(str(field(i, "title"))), link: str(field(i, "link")) || str(field(i, "guid")), publishedAt: iso(str(field(i, "pubDate")) || str(field(i, "dc:date"))),
      body: textOf(str(field(i, "description"))), issuer: textOf(str(field(i, "dc:contributor"))), language: str(field(i, "dc:language")).toLowerCase(),
    }));
  }
  const feed = field(doc, "feed");
  if (feed === undefined) throw new Error("The feed is neither RSS nor Atom");
  return list(field(feed, "entry")).map((e) => ({
    title: textOf(str(field(e, "title"))), link: atomLink(e), publishedAt: iso(str(field(e, "published")) || str(field(e, "updated"))),
    body: textOf(str(field(e, "summary")) || str(field(e, "content"))), issuer: "", language: "",
  }));
}

function atomLink(entry: unknown): string {
  const links = list(field(entry, "link"));
  const main = links.find((l) => ["", "alternate"].includes(str(field(l, "@rel")))) ?? links[0];
  return str(field(main, "@href"));
}

/** Reads EDGAR's "latest filings" Atom feed. One filing can appear once per filer, so rows may share an accession number. */
export function parseEdgar(source: string): FilingEntry[] {
  const out: FilingEntry[] = [];
  for (const e of list(field(field(xml(source), "feed"), "entry"))) {
    const title = textOf(str(field(e, "title"))).match(/^(.+?) - (.+) \((\d{10})\) \((.+)\)$/);
    const accession = str(field(e, "id")).match(/\d{10}-\d{2}-\d{6}/)?.[0];
    const filedAt = iso(str(field(e, "updated")));
    const indexUrl = atomLink(e);
    if (!title || !accession || !filedAt || !indexUrl) continue;
    const items = [...textOf(textOf(str(field(e, "summary")))).matchAll(/Item (\d+\.\d+):? *(.*?)(?= Item \d+\.\d+|$)/g)].map((m) => `${m[1]} ${m[2]}`.trim());
    out.push({ accession, cik: String(Number(title[3])), company: title[2]!, form: title[1]!, items, indexUrl, filedAt });
  }
  return out;
}

/** Picks the 8-K itself, and its press release exhibit when there is one, out of a filing's index page. */
export function filingDocuments(indexHtml: string, indexUrl: string): { primary: string | null; release: string | null } {
  let primary: string | null = null, release: string | null = null;
  for (const row of indexHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const href = row.match(/href="([^"]+)"/i)?.[1];
    if (!href) continue;
    const url = new URL(href.replace(/^\/ix\?doc=/, "").replace(/&amp;/g, "&"), indexUrl);
    if (url.host !== new URL(indexUrl).host || !/\/Archives\/.+\.(html?|txt)$/i.test(url.pathname)) continue;
    const cells = (row.match(/<td[\s\S]*?<\/td>/gi) ?? []).map(textOf);
    if (!primary && cells.some((c) => /^8-K(\/A)?$/.test(c))) primary = url.href;
    if (!release && cells.some((c) => /^EX-99(\.\d+)?$/.test(c))) release = url.href;
  }
  return { primary, release };
}

const US_VENUE = /^(nasdaq(\s?(gs|gm|cm|global( select)?( market)?|capital market))?|nyse(\s?(american|arca|mkt))?|new york stock exchange|amex|cboe|bats)$/i;

/**
 * Finds tickers written next to a US exchange, such as (NASDAQ: ABCD), (NYSE/TSX: RY) or (Nasdaq: GOOG, GOOGL).
 * Company names alone are never turned into tickers, and foreign or OTC listings are left out.
 */
export function exchangeTickers(text: string): string[] {
  const found = new Set<string>();
  for (const group of text.matchAll(/[([]([^()[\]]{3,120})[)\]]/g)) {
    let usVenue = false;
    for (const piece of group[1]!.split(/[;,|]|(?<=:[^:]*)\band\b(?=[^:]*:)/)) {
      const pair = piece.match(/^(.*?)[:：]\s*(.*)$/);
      if (pair) usVenue = pair[1]!.split(/\/|\band\b|&/).some((v) => US_VENUE.test(v.replace(/[®™]/g, "").trim()));
      if (!usVenue) continue;
      for (const raw of (pair ? pair[2]! : piece).split(/\band\b/)) {
        const t = raw.trim().replace(/^["“'‘]|["”'’]$/g, "").match(/^([A-Z]{1,5})(?:[.\-/]([A-Z]{1,2}))?$/);
        if (t) found.add(t[2] ? `${t[1]}.${t[2]}` : t[1]!);
      }
    }
  }
  return [...found];
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A republished story shows its real age in the dateline ("Dec. 16, 2026 /PRNewswire/") or in "originally published". */
export function originalDate(body: string, feedDate: string): string {
  const m = body.match(/\b([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})\s*(?:\/|\(|--|–|—)/) ?? body.match(/originally (?:published|issued|released)(?: on)? ([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})/i);
  const month = m ? MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) : -1;
  if (!m || month < 0) return feedDate;
  const dated = Date.UTC(Number(m[3]), month, Number(m[2]), 23, 59);
  return dated < Date.parse(feedDate) - 36 * 3_600_000 ? new Date(dated).toISOString() : feedDate;
}

/** Drops tracking parameters so one page has one address. */
export function tidyUrl(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  for (const k of [...url.searchParams.keys()]) if (/^(utm_|mc_|fbclid|gclid)/i.test(k)) url.searchParams.delete(k);
  url.hash = "";
  return url.href;
}

export const articleId = (url: string) => "n_" + createHash("sha256").update(url).digest("hex").slice(0, 20);
