import { createHash, timingSafeEqual } from "node:crypto";
const h = (s: string) => createHash("sha256").update(s).digest();
/** Fails closed: an unset secret never authorises anything. */
export const bearerOk = (req: Request, secret: string | undefined) => !!secret && timingSafeEqual(h(req.headers.get("authorization") ?? ""), h(`Bearer ${secret}`));
export const fingerprint = (s: string) => createHash("sha256").update(s.trim().toLowerCase()).digest("hex");
