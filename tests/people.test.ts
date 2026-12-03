import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildReport } from '../src/lib/people';
import { ERIK } from '../src/lib/fulfil';

describe('people report', () => {
  const leads = [
    { time: '2026-12-01T10:00:00.000Z', email: 'A@x.com', name: 'Ann', page: 'erikhbush.com/scan', score: 30, consent: true, tags: { via: 'fog_scan', utm_source: 'instagram' } },
    { time: '2026-12-02T10:00:00.000Z', email: 'a@x.com', page: 'erikhbush.com/scan', score: 70, consent: true, tags: { via: 'fog_scan' } },
    { time: '2026-12-01T11:00:00.000Z', email: 'b@y.com', page: '/crash/', dept: 'ops', score: 40, tags: { utm_source: 'linkedin' } },
    { time: '2026-12-01T12:00:00.000Z', email: 'c@z.com', page: '/crash/' },
  ];
  const log = [
    { key: 'cs:1', kind: 'report', email: 'b@y.com', status: 'sent', at: '2026-12-02T09:00:00.000Z' },
    { key: 'cs:2', kind: 'keystones', email: 'd@w.com', status: 'price-mismatch', at: '2026-12-02T09:00:00.000Z' },
    { key: 'cs:3', kind: 'report', email: ERIK, status: 'sent', at: '2026-12-02T09:00:00.000Z' },
  ];
  const r = buildReport(leads, log);

  it('merges by email case-insensitively and keeps first-touch source', () => {
    const a = r.people.find((p) => p.email === 'a@x.com');
    assert.ok(a);
    assert.equal(a.source, 'instagram');
    assert.equal(a.score, 70);
    assert.equal(a.segment, 'fog-clear');
  });
  it('links Stripe purchases to leads and skips mismatches and Erik', () => {
    assert.equal(r.totals.people, 3);
    assert.deepEqual(r.people.find((p) => p.email === 'b@y.com')?.bought, ['PROOF report']);
    assert.equal(r.people.find((p) => p.email === 'b@y.com')?.segment, 'buyer');
    assert.equal(r.totals.buyers, 1);
  });
  it('defaults to direct and the B2B lead message', () => {
    const c = r.people.find((p) => p.email === 'c@z.com');
    assert.equal(c?.source, 'direct');
    assert.equal(c?.segment, 'b2b-lead');
    assert.deepEqual(r.sources.find((s) => s.source === 'linkedin'), { source: 'linkedin', people: 1, buyers: 1 });
  });
});

import { dashboardKey, keyMatches } from '../src/lib/people-key';

it('people key: env key wins, else derived from the webhook secret, else none', () => {
  assert.equal(dashboardKey({ DASHBOARD_KEY: 'abc' }), 'abc');
  const derived = dashboardKey({ STRIPE_WEBHOOK_SECRET: 'whsec_x' });
  assert.equal(derived?.length, 32);
  assert.equal(dashboardKey({}), null);
  assert.ok(keyMatches(derived!, { STRIPE_WEBHOOK_SECRET: 'whsec_x' }));
  assert.ok(!keyMatches('wrong', { STRIPE_WEBHOOK_SECRET: 'whsec_x' }));
  assert.ok(!keyMatches(undefined, {}));
});
