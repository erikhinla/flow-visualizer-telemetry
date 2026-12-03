import { createHmac, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ERIK, PUBLIC_BASE, sendMail } from './fulfil';

type Env = Record<string, string | undefined>;

/**
 * Key for the private People page. DASHBOARD_KEY when set; otherwise derived from STRIPE_WEBHOOK_SECRET,
 * which is already on the server, so the page works without another env var. Null when neither exists.
 */
export function dashboardKey(env: Env = process.env): string | null {
  if (env.DASHBOARD_KEY) return env.DASHBOARD_KEY;
  if (!env.STRIPE_WEBHOOK_SECRET) return null;
  return createHmac('sha256', env.STRIPE_WEBHOOK_SECRET).update('people-dashboard').digest('base64url').slice(0, 32);
}

export function keyMatches(given: string | undefined, env: Env = process.env): boolean {
  const expected = dashboardKey(env);
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const peopleUrl = (key: string) => `${PUBLIC_BASE}/people?key=${encodeURIComponent(key)}`;

const STAMP = path.join(DATA_DIR, 'people-link-sent.txt');
const GAP_MS = 10 * 60 * 1000;

/** Emails the People link to Erik only, at most once every 10 minutes. */
export async function emailPeopleLink(now = Date.now()): Promise<'sent' | 'recent' | 'no-key' | 'failed'> {
  const key = dashboardKey();
  if (!key) return 'no-key';
  const last = Number(await fs.readFile(STAMP, 'utf8').catch(() => '0'));
  if (now - last < GAP_MS) return 'recent';
  const url = peopleUrl(key);
  const r = await sendMail({
    to: ERIK,
    subject: 'Your People dashboard link',
    text: `Leads, sources and BACK / PROOF purchases, live:\n${url}\n\nBookmark it. Keep it private.`,
    html: `<p>Leads, sources and BACK / PROOF purchases, live:</p><p><a href="${url}">Open People dashboard</a></p><p>Bookmark it. Keep it private.</p>`,
  });
  if (!r.ok || r.via.includes('outbox')) return 'failed';
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(STAMP, String(now));
  return 'sent';
}
