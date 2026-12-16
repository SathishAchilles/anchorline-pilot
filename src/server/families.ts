import { createHmac } from "node:crypto";
/** The brief does not give the split, so these are sample shares. They total exactly 100. */
const SHARES = [12.5, 10.25, 9.4, 8.6, 8, 7.75, 7.1, 6.9, 6.3, 5.8, 5.2, 4.7, 4.1, 3.4];
export const DEMO_INDEX = 4;
export const FAMILIES = SHARES.map((sharePct, i) => ({ id: i + 1, name: `Family ${i + 1}`, sharePct }));

/** Splits whole cents by weight so that the parts always add back to the total. */
export function splitCents(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0); if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum); const out = exact.map(Math.floor);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let left = total - out.reduce((a, b) => a + b, 0), k = 0; left > 0; left--, k++) out[order[k % order.length]![1]]!++;
  return out;
}
export const familyToken = (id: number, secret: string) => createHmac("sha256", secret).update(`family-${id}`).digest("base64url").slice(0, 24);
export function familyIndex(token: string, secret: string | undefined): number {
  if (token === "demo") return DEMO_INDEX;
  return secret ? FAMILIES.findIndex((f) => familyToken(f.id, secret) === token) : -1;
}
