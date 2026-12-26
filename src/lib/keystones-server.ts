import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ERIK, findEntry, sendMail } from './fulfil';
import { templated } from './mail-templates';
import { FREE_TEAM_CAP, BACK_INTRO_LIMIT, BACK_INTRO_PRICE, BACK_LIST_PRICE } from './keystones-prices';

/** Server-only rules for paid BACK builds. */
/** Intro: $74 for the first 50 real purchases. After that the checkout switches to the $347 link on its own. */
export const INTRO_LINK = 'plink_1UWneMCMxQwcbhDnAVR5sHw4';
export const INTRO_URL = 'https://buy.stripe.com/cNi3cu37N7oy2XFggqc3m09';
export const INTRO_PRICE = 'price_1UWneDCMxQwcbhDno0WDq2OP';
export const FULL_LINK = 'plink_1UWnePCMxQwcbhDny8Kk00jy';
export const FULL_URL = 'https://buy.stripe.com/5kQ00ifUz7oy0Px6FQc3m0a';
export const FULL_PRICE = 'price_1UWneGCMxQwcbhDnCZ2ByTQO';
/** Legacy $49 / $349 links (before 2026-10-31). Still accepted by the webhook so an in-flight purchase fulfils. */
export const LEGACY_INTRO_LINK = 'plink_1UTtQmCMxQwcbhDnaucAfhpI';
export const LEGACY_FULL_LINK = 'plink_1UTtbECMxQwcbhDnHyV8ZqQv';
export const INTRO_LIMIT = BACK_INTRO_LIMIT;
/** Subtotal in cents (before any code) each link must show in USD. */
export const SUBTOTAL: Record<string, number> = {
  [INTRO_LINK]: BACK_INTRO_PRICE * 100,
  [FULL_LINK]: BACK_LIST_PRICE * 100,
  [LEGACY_INTRO_LINK]: 4900,
  [LEGACY_FULL_LINK]: 34900,
};
export const MAX_BUILDS = 5;
export const ZIP_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_BODY = 100_000;
const ZIP_DIR = path.join(DATA_DIR, 'keystones');
const BUILDS = path.join(DATA_DIR, 'keystones-builds.json');

export const SESSION_RE = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;
/** Free pass: random id, plus the PROOF code when the buyer came from PROOF. */
export const FREE_RE = /^ks_free_[A-Za-z0-9]{24}(?:\.(p1_[acs]_[1-4]{15}))?$/;
export function freePass(ref: string): string {
  const id = `ks_free_${randomBytes(18).toString('base64').replace(/[^A-Za-z0-9]/g, '').padEnd(24, 'x').slice(0, 24)}`;
  return /^p1_[acs]_[1-4]{15}$/.test(ref) ? `${id}.${ref}` : id;
}
// Each occupied slot is one issued pass. Publishing a complete file with link()
// is atomic across workers and never overwrites a concurrent winner.
function claimPath(slot: number) {
  return path.join(DATA_DIR, `keystones-free-${slot}.json`);
}

async function claimedPass(slot: number): Promise<string | null> {
  try {
    return JSON.parse(await fs.readFile(claimPath(slot), 'utf8')).pass;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function claimFreePass(ref: string, previous: string) {
  const [index, saved] = previous.split(':');
  const slot = Number(index);
  if (Number.isInteger(slot) && slot >= 1 && slot <= FREE_TEAM_CAP && saved && await claimedPass(slot) === saved) {
    return { slot, pass: saved };
  }
  if (await claimedPass(FREE_TEAM_CAP)) return null;
  const pass = freePass(ref);
  const tmp = path.join(DATA_DIR, `.${pass}.tmp`);
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(tmp, JSON.stringify({ pass }), { flag: 'wx', mode: 0o600 });
  try {
    for (let slot = 1; slot <= FREE_TEAM_CAP; slot++) {
      try {
        await fs.link(tmp, claimPath(slot));
        return { slot, pass };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    return null;
  } finally {
    await fs.unlink(tmp);
  }
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;

/** Paid session check. The entry is only written by the signed Stripe webhook after it saw payment_status paid, this payment link and the list price. */
export async function paidSession(sessionId: string): Promise<{ email: string | null; code: string | null } | null> {
  const free = FREE_RE.exec(sessionId);
  if (free) return { email: null, code: free[1] ?? null };
  if (!SESSION_RE.test(sessionId)) return null;
  const entry = await findEntry(`cs:${sessionId}`);
  if (!entry || entry.kind !== 'keystones' || entry.status !== 'paid') return null;
  const code = /(?:^|\| )code=(p1_[acs]_[1-4]+)/.exec(entry.detail ?? '')?.[1] ?? null;
  return { email: entry.email, code };
}

// ---- build counter (one small JSON file, writes serialized) ----
let chain: Promise<unknown> = Promise.resolve();
async function readBuilds(): Promise<Record<string, number>> {
  try { return JSON.parse(await fs.readFile(BUILDS, 'utf8')) as Record<string, number>; } catch { return {}; }
}
export async function buildsUsed(sessionId: string): Promise<number> {
  return (await readBuilds())[sessionId] ?? 0;
}
/** Reserve one build. Returns the build number (1-based) or null when all are used. */
export function reserveBuild(sessionId: string): Promise<number | null> {
  const run = chain.then(async () => {
    const b = await readBuilds();
    const used = b[sessionId] ?? 0;
    if (used >= MAX_BUILDS) return null;
    b[sessionId] = used + 1;
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${BUILDS}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(b));
    await fs.rename(tmp, BUILDS);
    return used + 1;
  });
  chain = run.catch(() => undefined);
  return run;
}
/** Give a build back when the generator failed, so a server error doesn't cost the buyer a build. */
export function releaseBuild(sessionId: string): Promise<void> {
  const run = chain.then(async () => {
    const b = await readBuilds();
    if (b[sessionId]) b[sessionId] -= 1;
    const tmp = `${BUILDS}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(b));
    await fs.rename(tmp, BUILDS);
  });
  chain = run.catch(() => undefined);
  return run;
}

// ---- per-IP rate limit (in memory, per container) ----
const hits = new Map<string, number[]>();
export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return fwd || req.headers.get('x-real-ip') || 'unknown';
}
export function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return list.length > limit;
}

// ---- input cleaning ----
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
/** One short answer, safe to become part of a file or folder name on Windows, Mac or Linux. */
export function safeText(v: unknown, max = 120): string {
  if (typeof v !== 'string') return '';
  let s = v.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\/:*?"<>|]/g, ' ');
  s = s.replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  if (RESERVED.test(s.split('.')[0].trim())) s = '';
  return s.slice(0, max).trim();
}
/** Longer free text (mandatory wording, legal lines): control characters out, length capped. Never used as a path. */
export function safeLong(v: unknown, max = 1000): string {
  if (typeof v !== 'string') return '';
  return v.normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
export function safeList(v: unknown, maxItems = 30, max = 120): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) return [];
  return Array.from(new Set(v.map((x) => safeText(x, max)).filter(Boolean))).slice(0, maxItems);
}

// ---- stored zips ----
export async function storeZip(file: string, name: string, sessionId: string): Promise<string> {
  await fs.mkdir(ZIP_DIR, { recursive: true });
  const token = randomBytes(24).toString('base64url');
  await fs.copyFile(file, path.join(ZIP_DIR, `${token}.zip`));
  await fs.writeFile(path.join(ZIP_DIR, `${token}.json`), JSON.stringify({ name, session: sessionId, at: Date.now() }));
  return token;
}
export async function readZip(token: string): Promise<{ name: string; data: Buffer } | null> {
  if (!TOKEN_RE.test(token)) return null;
  try {
    const meta = JSON.parse(await fs.readFile(path.join(ZIP_DIR, `${token}.json`), 'utf8')) as { name: string; at: number };
    if (Date.now() - meta.at > ZIP_TTL_MS) return null;
    return { name: meta.name, data: await fs.readFile(path.join(ZIP_DIR, `${token}.zip`)) };
  } catch { return null; }
}
/** Delete zips older than 24 hours. Runs on every keystones request and once an hour. */
export async function sweepZips(now = Date.now()): Promise<number> {
  let removed = 0;
  let names: string[] = [];
  try { names = await fs.readdir(ZIP_DIR); } catch { return 0; }
  for (const n of names) {
    const p = path.join(ZIP_DIR, n);
    try {
      const st = await fs.stat(p);
      if (now - st.mtimeMs > ZIP_TTL_MS) { await fs.rm(p, { force: true }); removed += 1; }
    } catch { /* already gone */ }
  }
  return removed;
}
const g = globalThis as { __ksSweep?: NodeJS.Timeout };
if (!g.__ksSweep && process.env.NODE_ENV !== 'test') {
  g.__ksSweep = setInterval(() => { void sweepZips(); }, 60 * 60 * 1000);
  g.__ksSweep.unref?.();
}

// ---- intro counter, from the signed webhook ledger ----
/** Real paid Keystones purchases: unlocked and with money collected (a 100%-off test order has total=0 and doesn't count).
 * Counts every paid Keystones entry regardless of link, so the legacy $49 and the new $74 intro links share one 50-buyer count. */
export async function purchasesSold(): Promise<number> {
  let log: Array<{ kind?: string; status?: string; detail?: string }> = [];
  try { log = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'fulfilment-log.json'), 'utf8')); } catch { return 0; }
  return log.filter((e) => e.kind === 'keystones' && e.status === 'paid' && Number(/total=(\d+)/.exec(e.detail ?? '')?.[1] ?? 0) > 0).length;
}
export async function offerState() {
  const sold = await purchasesSold();
  const intro = sold < INTRO_LIMIT;
  return { free: !(await claimedPass(FREE_TEAM_CAP)), intro, sold, left: Math.max(0, INTRO_LIMIT - sold), limit: INTRO_LIMIT, price: intro ? BACK_INTRO_PRICE : BACK_LIST_PRICE, listPrice: BACK_LIST_PRICE, url: intro ? INTRO_URL : FULL_URL };
}

// ---- close the $74 intro link when the cap is hit ----
const CAP_MARK = () => path.join(DATA_DIR, 'keystones-intro-closed.json');
type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;
/**
 * Called after each paid Keystones entry. At 50 real purchases it deactivates the $74 intro payment link through the
 * Stripe API (STRIPE_LINK_KEY: a restricted key with Payment Links write only) and tells Erik once.
 * Without a key, or if Stripe fails, Erik gets the notice to switch it off by hand; it retries on the next sale.
 */
export async function closeIntroIfCapped(fetchImpl: Fetch = fetch as unknown as Fetch): Promise<string> {
  const sold = await purchasesSold();
  if (sold < INTRO_LIMIT) return 'open';
  try { const m = JSON.parse(await fs.readFile(CAP_MARK(), 'utf8')); if (m.closed) return 'already-closed'; } catch { /* not closed yet */ }
  const key = process.env.STRIPE_LINK_KEY || '';
  let result = 'no key on the server: deactivate the $74 intro link by hand';
  let closed = false;
  if (key) {
    try {
      const r = await fetchImpl(`https://api.stripe.com/v1/payment_links/${INTRO_LINK}`, {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `ks-intro-close-${INTRO_LINK}` }, body: 'active=false' });
      closed = r.ok;
      result = r.ok ? 'deactivated automatically' : `Stripe answered ${r.status}: deactivate the $74 intro link by hand`;
    } catch (e) { result = `Stripe call failed (${e instanceof Error ? e.message : 'error'}): deactivate the $74 intro link by hand`; }
  }
  let prev: { notified?: string } = {};
  try { prev = JSON.parse(await fs.readFile(CAP_MARK(), 'utf8')); } catch { /* none */ }
  if (prev.notified !== result) {
    const t = templated('keystones_cap_erik', { SOLD: String(sold), RESULT: result });
    await sendMail({ to: ERIK, subject: t.subject, html: t.html, text: t.text, template: t.template, idempotencyKey: `ks-cap:${closed ? 'closed' : 'manual'}` });
  }
  await fs.writeFile(CAP_MARK(), JSON.stringify({ closed, notified: result, sold, at: new Date().toISOString() }));
  return closed ? 'closed' : 'manual';
}
