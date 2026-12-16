import type { Fetch } from "./http";

const PRIVATE = /^(localhost|.*\.(local|internal|localhost)|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[)/i;
const HOME = /^\/?([a-z]{2}([-_][a-z]{2})?\/?)?((home|index|default)(\.\w+)?\/?)?$/i;

const isHome = (u: URL) => HOME.test(u.pathname) && !u.search;

function publicUrl(raw: string, base?: URL): URL | null {
  try {
    const u = new URL(raw, base);
    return /^https?:$/.test(u.protocol) && !PRIVATE.test(u.hostname) ? u : null;
  } catch { return null; }
}

/** Reads only the start of a page, enough to see its title. */
async function head(res: Response, limit = 65_536): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (text.length < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return text;
}

/**
 * true: a specific page loads. false: it is gone, or it lands on a homepage.
 * null: we could not tell, because the site blocks automation, sits behind a paywall, or had a temporary fault.
 */
export async function checkLink(raw: string, o: { fetch: Fetch; userAgent: string; timeoutMs: number }): Promise<boolean | null> {
  let url = publicUrl(raw);
  if (!url || isHome(url)) return false;
  const signal = AbortSignal.timeout(o.timeoutMs);
  try {
    for (let hop = 0; hop < 8; hop++) {
      const res: Response = await o.fetch(url.href, { redirect: "manual", signal, headers: { "user-agent": o.userAgent, accept: "text/html,*/*;q=0.8" } });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next) {
        await res.body?.cancel();
        url = publicUrl(next, url);
        if (!url) return false;
        continue;
      }
      if (res.status === 404 || res.status === 410) { await res.body?.cancel(); return false; }
      if (!res.ok) { await res.body?.cancel(); return null; }
      if (isHome(url)) { await res.body?.cancel(); return false; }
      const title = (await head(res)).match(/<title[^>]*>([^<]*)/i)?.[1] ?? "";
      if (/\b404\b|page not found|page (is )?no longer available/i.test(title)) return false;
      if (/just a moment|access denied|attention required|are you a robot/i.test(title)) return null;
      return true;
    }
    return null;
  } catch {
    return null;
  }
}
