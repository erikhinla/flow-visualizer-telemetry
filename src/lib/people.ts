import { promises as fs } from 'node:fs';
import path from 'node:path';
import { LEADS_DIR, type LeadStored } from './clicks-store';
import { DATA_DIR, ERIK, type LogEntry } from './fulfil';

/** Paid offer names as the Stripe webhook logs them, in buyer words. */
export const PRODUCT_LABELS: Record<string, string> = {
  report: 'PROOF report',
  toolkit: 'Toolkit',
  refresh: 'Monthly refresh',
  'refresh-cycle': 'Monthly refresh',
  keystones: 'Keystones',
};

export type Segment = 'buyer' | 'fog-carrying' | 'fog-clear' | 'b2b-lead';

export interface Person {
  email: string;
  name?: string;
  firstSeen: string;
  lastSeen: string;
  source: string;
  campaign?: string;
  entry: string;
  pages: string[];
  score?: number;
  dept?: string;
  consent: boolean;
  bought: string[];
  segment: Segment;
  retarget: string;
  referral: string;
}

export interface SourceRow { source: string; people: number; buyers: number }
export interface ProductRow { product: string; buyers: number }

export interface PeopleReport {
  people: Person[];
  sources: SourceRow[];
  products: ProductRow[];
  totals: { people: number; buyers: number; consented: number };
  skippedLines: number;
}

type LeadLine = LeadStored & { score?: number; dept?: string; consent?: boolean };

const isFogScan = (page: string) => page.includes('erikhbush.com');

function sourceOf(lead: LeadLine): string {
  const t = lead.tags ?? {};
  if (t.utm_source) return t.utm_source;
  return t.via && t.via !== 'fog_scan' ? t.via : 'direct';
}

/** Messaging per segment. Problem and outcome first, short, present tense. */
export const MESSAGES: Record<Segment, { retarget: string; referral: string }> = {
  buyer: {
    retarget: 'Next month starts where this one ended. Run PROOF again and see what moved.',
    referral: 'Know a team losing hours to the same handoffs? Send them PROOF: transformby10x.com/proof',
  },
  'b2b-lead': {
    retarget: 'Are your workflows wasting time and money? PROOF shows where, in your own numbers.',
    referral: 'Know a lead buried in status updates? Send them Context Crash: transformby10x.com/crash/',
  },
  'fog-carrying': {
    retarget: 'Still carrying the whole day in your head? 20 minutes clears one surface. Start the Daily Friction Check.',
    referral: 'Know someone buried in tabs and loose ends? Send them the Fog Scan: erikhbush.com/scan',
  },
  'fog-clear': {
    retarget: 'Clear enough today. 20 minutes a day keeps it that way. Daily Friction Check.',
    referral: 'Know someone buried in tabs and loose ends? Send them the Fog Scan: erikhbush.com/scan',
  },
};

function segmentOf(p: Pick<Person, 'bought' | 'entry' | 'score'>): Segment {
  if (p.bought.length) return 'buyer';
  if (isFogScan(p.entry)) return typeof p.score === 'number' && p.score >= 50 ? 'fog-clear' : 'fog-carrying';
  return 'b2b-lead';
}

/** Builds one row per email from lead lines (oldest first) and the Stripe fulfilment log. */
export function buildReport(leads: LeadLine[], log: LogEntry[], skippedLines = 0): PeopleReport {
  const byEmail = new Map<string, Omit<Person, 'segment' | 'retarget' | 'referral'>>();
  const sorted = [...leads].sort((a, b) => a.time.localeCompare(b.time));
  for (const lead of sorted) {
    const key = lead.email.toLowerCase();
    const seen = byEmail.get(key);
    if (!seen) {
      byEmail.set(key, {
        email: key,
        ...(lead.name ? { name: lead.name } : {}),
        firstSeen: lead.time,
        lastSeen: lead.time,
        source: sourceOf(lead),
        ...(lead.tags?.utm_campaign ? { campaign: lead.tags.utm_campaign } : {}),
        entry: lead.page,
        pages: lead.page ? [lead.page] : [],
        ...(typeof lead.score === 'number' ? { score: lead.score } : {}),
        ...(lead.dept ? { dept: lead.dept } : {}),
        consent: lead.consent === true,
        bought: [],
      });
      continue;
    }
    seen.lastSeen = lead.time;
    if (lead.name) seen.name = lead.name;
    if (lead.page && !seen.pages.includes(lead.page)) seen.pages.push(lead.page);
    if (typeof lead.score === 'number') seen.score = lead.score;
    if (lead.dept) seen.dept = lead.dept;
    if (lead.consent === true) seen.consent = true;
  }

  const erik = ERIK.toLowerCase();
  for (const entry of log) {
    if (!entry.email || entry.status === 'price-mismatch') continue;
    const key = entry.email.toLowerCase();
    if (key === erik) continue;
    const label = PRODUCT_LABELS[entry.kind] ?? entry.kind;
    let person = byEmail.get(key);
    if (!person) {
      person = { email: key, firstSeen: entry.at, lastSeen: entry.at, source: 'stripe (no lead record)', entry: '', pages: [], consent: false, bought: [] };
      byEmail.set(key, person);
    }
    if (!person.bought.includes(label)) person.bought.push(label);
    if (entry.at > person.lastSeen) person.lastSeen = entry.at;
  }

  const people: Person[] = [...byEmail.values()]
    .map((p) => {
      const segment = segmentOf(p);
      return { ...p, segment, ...MESSAGES[segment] };
    })
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));

  const sourceMap = new Map<string, SourceRow>();
  const productMap = new Map<string, number>();
  for (const p of people) {
    const row = sourceMap.get(p.source) ?? { source: p.source, people: 0, buyers: 0 };
    row.people += 1;
    if (p.bought.length) row.buyers += 1;
    sourceMap.set(p.source, row);
    for (const b of p.bought) productMap.set(b, (productMap.get(b) ?? 0) + 1);
  }

  return {
    people,
    sources: [...sourceMap.values()].sort((a, b) => b.people - a.people),
    products: [...productMap.entries()].map(([product, buyers]) => ({ product, buyers })).sort((a, b) => b.buyers - a.buyers),
    totals: { people: people.length, buyers: people.filter((p) => p.bought.length).length, consented: people.filter((p) => p.consent).length },
    skippedLines,
  };
}

/** Reads every leads-*.jsonl file and the fulfilment log from disk. A bad line is counted, not stored. */
export async function loadReport(): Promise<PeopleReport> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(LEADS_DIR)).filter((f) => /^leads-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const leads: LeadLine[] = [];
  let skipped = 0;
  for (const file of files) {
    const text = await fs.readFile(path.join(LEADS_DIR, file), 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as LeadLine;
        if (typeof row.email === 'string' && typeof row.time === 'string') leads.push(row);
        else skipped += 1;
      } catch {
        skipped += 1;
      }
    }
  }
  let log: LogEntry[] = [];
  try {
    log = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'fulfilment-log.json'), 'utf8')) as LogEntry[];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return buildReport(leads, log, skipped);
}
