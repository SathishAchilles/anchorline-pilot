import type { InboundEmail } from "../core/types";

export interface SenderCheck { ok: boolean; why: string }

/** Removes (comments), which may be nested, without touching quoted text. Comments are free text a sender can influence. */
function withoutComments(s: string): string {
  let out = "", depth = 0, quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\") { if (!depth) out += c + (s[i + 1] ?? ""); i++; continue; }
    if (c === '"' && !depth) quoted = !quoted;
    if (c === "(" && !quoted) { depth++; continue; }
    if (c === ")" && !quoted && depth) { depth--; out += " "; continue; }
    if (!depth) out += c;
  }
  return out;
}

function splitOutsideQuotes(s: string): string[] {
  return (s.match(/(?:"(?:\\.|[^"\\])*"|[^;"]|")+/g) ?? []).map((p) => p.trim()).filter(Boolean);
}

interface Result { method: string; result: string; props: Map<string, string> }

function parseHeader(raw: string): { server: string; results: Result[] } {
  const [first = "", ...rest] = splitOutsideQuotes(withoutComments(raw.replace(/^authentication-results:/i, "").replace(/\r?\n[ \t]*/g, " ")));
  const results = rest.flatMap((part): Result[] => {
    const head = part.match(/^([\w-]+)(?:\s*\/\s*\d+)?\s*=\s*([\w-]+)/);
    if (!head) return [];
    const props = new Map<string, string>();
    for (const p of part.slice(head[0].length).matchAll(/([\w-]+\.[\w-]+)\s*=\s*("(?:\\.|[^"\\])*"|\S+)/g)) {
      const name = p[1]!.toLowerCase();
      if (!props.has(name)) props.set(name, p[2]!.replace(/^"|"$/g, "").toLowerCase());
    }
    return [{ method: head[1]!.toLowerCase(), result: head[2]!.toLowerCase(), props }];
  });
  return { server: first.split(/\s+/)[0]!.toLowerCase(), results };
}

/** The signing domain must be the trusted domain, or the parent that owns it (mail.example.com signed by example.com). */
const aligned = (signer: string, trusted: string) => signer === trusted || (signer.includes(".") && trusted.endsWith(`.${signer}`));

function signedByDomain(r: Result, domain: string): boolean {
  if (r.method !== "dkim" || r.result !== "pass") return false;
  const d = r.props.get("header.d");
  const i = r.props.get("header.i")?.split("@").pop();
  if (!d && !i) return false;
  return (!d || aligned(d, domain)) && (!i || aligned(i, domain));
}

/**
 * Trusts only what our own mail provider wrote. Providers add their header above everything the sender sent,
 * so the first one carrying the provider's exact name is genuine and any lower copy is ignored.
 */
export function verifySender(email: Pick<InboundEmail, "from" | "authResults">, trustedAddress: string, receiverHost = "mx.google.com"): SenderCheck {
  const trusted = trustedAddress.trim().toLowerCase();
  const domain = trusted.match(/^[^\s@<>,;"]+@([a-z0-9.-]+\.[a-z0-9-]+)$/)?.[1];
  if (!domain) return { ok: false, why: "The trusted address is missing or malformed" };
  if (email.from.trim().toLowerCase() !== trusted) return { ok: false, why: "The sender is not the trusted address" };

  const header = email.authResults.map(parseHeader).find((h) => h.server === receiverHost.toLowerCase());
  if (!header) return { ok: false, why: `No authentication result from ${receiverHost}` };
  if (header.results.some((r) => r.method === "dmarc" && r.result === "fail")) return { ok: false, why: "DMARC failed" };
  if (!header.results.some((r) => r.method === "dkim" && r.result === "pass")) return { ok: false, why: "No valid DKIM signature" };
  if (!header.results.some((r) => signedByDomain(r, domain))) return { ok: false, why: `The DKIM signature is not from ${domain}` };
  return { ok: true, why: `Exact address with DKIM from ${domain}` };
}

const FORWARD = /^\s*>*\s*(-{2,}\s*forwarded message\s*-{2,}|begin forwarded message:|-+\s*forwarded by\b.*)/i;
const ORIGINAL = /^\s*-{2,}\s*original message\s*-{2,}\s*$/i;
const HEADER_LINE = /^\s*\*?(from|sent|date|to|cc|subject)\s*:\*?\s+\S/i;

/** Length in lines of an "On <date>, <person> wrote:" line starting at i, which may wrap. 0 if there is none. */
function attributionAt(lines: string[], i: number): number {
  if (!/^\s*On\s/.test(lines[i]!)) return 0;
  let joined = "";
  for (let n = 0; n < 5 && i + n < lines.length; n++) {
    const line = lines[i + n]!.trim();
    if (!line) return 0;
    joined += ` ${line}`;
    if (/\bwrote:$/.test(line)) return /\d/.test(joined) && /(<[^>]*@[^>]*>|\d{1,2}:\d{2}|\b\d{4}\b)/.test(joined) ? n + 1 : 0;
  }
  return 0;
}

/** Outlook puts a block of From / Sent / To / Subject lines above the older message. */
function outlookAt(lines: string[], i: number): boolean {
  if (!/^\s*\*?from\s*:/i.test(lines[i]!)) return false;
  const names = new Set(lines.slice(i, i + 7).flatMap((l) => l.match(HEADER_LINE)?.[1]?.toLowerCase() ?? []));
  return names.has("from") && (names.has("sent") || names.has("date")) && (names.has("to") || names.has("subject"));
}

/**
 * Keeps what the sender typed and drops quoted history.
 * `forwarded` is true when the message passes on someone else's: there is a forward marker, or nothing new above the old message.
 */
export function newText(body: string): { text: string; forwarded: boolean } {
  const lines = body.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").split("\n");
  const kept: string[] = [];
  let forwarded = false, cutOldMessage = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FORWARD.test(line) && !/^\s*>/.test(line)) { forwarded = true; break; }
    if (ORIGINAL.test(line) || outlookAt(lines, i)) { cutOldMessage = true; break; }
    const span = attributionAt(lines, i);
    if (span) {
      const next = lines.slice(i + span).find((l) => l.trim());
      // With "> " marks we can still see a reply typed below the quote. Without them everything below is old.
      if (next === undefined || !/^\s*>/.test(next)) break;
      i += span - 1;
      continue;
    }
    if (/^\s*>/.test(line)) continue;
    kept.push(line);
  }
  while (kept.length && /^[\s_-]*$/.test(kept.at(-1)!)) kept.pop();
  const text = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text, forwarded: forwarded || (cutOldMessage && !text) };
}
