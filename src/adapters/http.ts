export type Fetch = typeof fetch;

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class HttpError extends Error {
  constructor(readonly status: number, where: string, hint = "") {
    super(`HTTP ${status} from ${where}${hint}`);
  }
}

/** GET as text. Retries once on 429, 5xx, timeout or a dropped connection. The timeout covers the body too. */
export async function getText(
  url: string,
  o: { fetch: Fetch; headers?: Record<string, string>; timeoutMs: number; retryDelayMs?: number },
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await o.fetch(url, { headers: o.headers, signal: AbortSignal.timeout(o.timeoutMs) });
      const body = await res.text();
      if (!res.ok) throw new HttpError(res.status, new URL(url).host);
      return body;
    } catch (e) {
      const permanent = e instanceof HttpError && e.status !== 429 && e.status < 500;
      if (permanent || attempt > 0) throw e;
      await sleep(o.retryDelayMs ?? 500);
    }
  }
}
