import type { Metadata } from 'next';
import { loadReport, type Segment } from '../../lib/people';
import { keyMatches } from '../../lib/people-key';

/** Reads the lead files on every request so new signups show at once. */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'People · PROOF',
  robots: { index: false, follow: false },
};

const SEGMENT_LABEL: Record<Segment, string> = {
  buyer: 'Bought',
  'b2b-lead': 'B2B lead, not bought',
  'fog-carrying': 'Fog Scan: carrying it',
  'fog-clear': 'Fog Scan: clear enough',
};

const day = (iso: string) => iso.slice(0, 10);

const SENT_NOTE: Record<string, string> = {
  sent: 'Sent. Check your inbox for the link.',
  recent: 'A link went out in the last 10 minutes. Check your inbox.',
  'no-key': 'The server has no key yet, so no link can be sent.',
  failed: 'The email did not send. Try again in a minute.',
};

const BASE = process.env.NEXT_PUBLIC_PROOF_BASE_PATH ?? '';

export default async function PeoplePage({ searchParams }: { searchParams: { key?: string; sent?: string } }) {
  if (!keyMatches(searchParams.key)) {
    return (
      <main className="people">
        <style>{CSS}</style>
        <h1>People</h1>
        <p className="lede">Private page. The link goes to Erik's inbox only.</p>
        <form method="post" action={`${BASE}/api/people/link`}>
          <button type="submit" className="send">Email me the link</button>
        </form>
        {searchParams.sent && <p className="lede">{SENT_NOTE[searchParams.sent] ?? ''}</p>}
      </main>
    );
  }
  const report = await loadReport();
  const { totals } = report;
  const segments = (Object.keys(SEGMENT_LABEL) as Segment[]).map((s) => ({
    segment: s,
    count: report.people.filter((p) => p.segment === s).length,
    sample: report.people.find((p) => p.segment === s),
  }));

  return (
    <main className="people">
      <style>{CSS}</style>
      <h1>People</h1>
      <p className="lede">
        Everyone who left an email on transformby10x.com or erikhbush.com, where they came from, what they bought, and the
        message to send them next.
      </p>

      <section className="tiles">
        <div><b>{totals.people}</b><span>people</span></div>
        <div><b>{totals.buyers}</b><span>bought</span></div>
        <div><b>{totals.people ? Math.round((100 * totals.buyers) / totals.people) : 0}%</b><span>of people bought</span></div>
        <div><b>{totals.consented}</b><span>OK to email</span></div>
      </section>

      <div className="grid">
        <section>
          <h2>Where they came from</h2>
          <table>
            <thead><tr><th>Source</th><th>People</th><th>Bought</th></tr></thead>
            <tbody>
              {report.sources.map((s) => (
                <tr key={s.source}><td>{s.source}</td><td>{s.people}</td><td>{s.buyers}</td></tr>
              ))}
              {!report.sources.length && <tr><td colSpan={3}>No signups yet.</td></tr>}
            </tbody>
          </table>
        </section>
        <section>
          <h2>What they bought</h2>
          <table>
            <thead><tr><th>Product</th><th>Buyers</th></tr></thead>
            <tbody>
              {report.products.map((p) => (
                <tr key={p.product}><td>{p.product}</td><td>{p.buyers}</td></tr>
              ))}
              {!report.products.length && <tr><td colSpan={2}>No Stripe purchases yet.</td></tr>}
            </tbody>
          </table>
          <p className="note">Stripe purchases only. Venmo and Cash App payments are not recorded here.</p>
        </section>
      </div>

      <section>
        <h2>Messaging by group</h2>
        <div className="scroll">
        <table>
          <thead><tr><th>Group</th><th>People</th><th>Retarget</th><th>Referral ask</th></tr></thead>
          <tbody>
            {segments.map(({ segment, count, sample }) => (
              <tr key={segment}>
                <td>{SEGMENT_LABEL[segment]}</td>
                <td>{count}</td>
                <td>{sample?.retarget ?? '—'}</td>
                <td>{sample?.referral ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <section>
        <h2>Everyone</h2>
        <div className="scroll">
          <table>
            <thead>
              <tr><th>Name</th><th>Email</th><th>First seen</th><th>Source</th><th>Came in on</th><th>Score</th><th>Bought</th><th>Group</th><th>OK to email</th></tr>
            </thead>
            <tbody>
              {report.people.map((p) => (
                <tr key={p.email}>
                  <td>{p.name ?? ''}</td>
                  <td>{p.email}</td>
                  <td>{day(p.firstSeen)}</td>
                  <td>{p.source}{p.campaign ? ` / ${p.campaign}` : ''}</td>
                  <td>{p.entry}</td>
                  <td>{p.score ?? ''}</td>
                  <td>{p.bought.join(', ')}</td>
                  <td>{SEGMENT_LABEL[p.segment]}</td>
                  <td>{p.consent ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.skippedLines > 0 && <p className="note">{report.skippedLines} unreadable lead lines were skipped.</p>}
      </section>
    </main>
  );
}

const CSS = `
.people{max-width:1200px;margin:0 auto;padding:48px 16px 80px;font-family:var(--font-sans),system-ui,sans-serif}
  .people .send { font: inherit; padding: 12px 20px; border: 0; border-radius: 8px; background: #111; color: #fff; cursor: pointer; }
.people h1{font-family:var(--font-display),sans-serif;font-size:clamp(40px,6vw,72px);margin:0 0 8px}
.people h2{font-size:20px;margin:40px 0 12px}
.people .lede{max-width:60ch;opacity:.8;margin:0 0 28px}
.people .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}
.people .tiles div{border:1px solid currentColor;border-radius:12px;padding:16px;opacity:.95}
.people .tiles b{display:block;font-size:36px;line-height:1}
.people .tiles span{font-size:14px;opacity:.75}
.people .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:0 32px}
.people .scroll table{min-width:640px}
.people table{width:100%;border-collapse:collapse;font-size:14px}
.people th,.people td{text-align:left;padding:8px 10px;border-bottom:1px solid rgba(127,127,127,.3);vertical-align:top}
.people th{font-weight:600;white-space:nowrap}
.people .scroll{overflow-x:auto}
.people .note{font-size:13px;opacity:.7;margin-top:8px}
`;
