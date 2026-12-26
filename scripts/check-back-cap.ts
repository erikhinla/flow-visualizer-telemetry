import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

async function main() {
  const dir = await mkdtemp(path.join(tmpdir(), 'back-cap-'));
  process.env.DATA_DIR = dir;
  process.env.PUBLIC_BASE_URL = 'https://example.test';
  try {
    const { GET: checkout, HEAD } = await import('../src/app/api/keystones/checkout/route');
    const { GET: offer } = await import('../src/app/api/keystones/offer/route');
    const { paidSession, FREE_RE } = await import('../src/lib/keystones-server');
    const ref = 'p1_a_123412341234123';
    const browser = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15';
    const endpoint = `https://example.test/api/keystones/checkout?ref=${ref}`;
    const request = (cookie = '') => new Request(endpoint, { headers: { cookie, 'User-Agent': browser } });
    const checkSkipped = (response: Response) => {
      assert.equal(response.status, 302);
      assert.equal(response.body, null);
      assert.deepEqual(Object.fromEntries(response.headers), {
        'cache-control': 'no-store',
        location: 'https://example.test/keystones',
      });
    };
    checkSkipped(HEAD());
    checkSkipped(await checkout(new Request(request(), { method: 'HEAD' })));
    checkSkipped(await checkout(new Request(endpoint)));
    for (const [name, value] of [
      ['User-Agent', 'Googlebot/2.1'],
      ['User-Agent', ''],
      ['Purpose', 'prefetch'],
      ['Sec-Purpose', 'prefetch;prerender'],
      ['X-Moz', 'prefetch'],
      ['Next-Router-Prefetch', ''],
    ]) {
      const probe = request();
      probe.headers.set(name, value);
      checkSkipped(await checkout(probe));
    }
    console.log('HEAD, bot, missing or empty UA, and prefetch requests: 302 /keystones without a pass');
    const isFree = async () => (await (await offer(new Request('https://example.test/api/keystones/offer'))).json()).free;
    const ids = new Set<string>();
    let cookie = '';
    let first = '';
    for (let i = 1; i <= 20; i++) {
      assert.equal(await isFree(), true);
      const response = await checkout(request());
      assert.equal(response.status, 302);
      const url = new URL(response.headers.get('location')!);
      assert.equal(url.pathname, '/keystones');
      const id = url.searchParams.get('session_id')!;
      assert.match(id, FREE_RE);
      ids.add(id);
      if (i === 1) {
        first = id;
        cookie = response.headers.get('set-cookie')!.split(';')[0];
        assert.equal((await checkout(request(cookie))).headers.get('location'), url.href);
      }
    }
    assert.equal(ids.size, 20);
    console.log('Claims 1-20: 302 /keystones, 20 distinct free passes, retry reused pass #1');
    assert.equal(await isFree(), false);
    console.log('Offer after claim 20: free:false');
    const paid = await checkout(request());
    assert.equal(paid.status, 302);
    const stripe = new URL(paid.headers.get('location')!);
    assert.equal(stripe.origin, 'https://buy.stripe.com');
    assert.equal(stripe.searchParams.get('client_reference_id'), ref);
    console.log('Claim 21: 302 buy.stripe.com with PROOF reference');
    assert.deepEqual(await paidSession(first), { email: null, code: ref });
    console.log('Pass #1 still valid after claim 21');
    await rm(path.join(dir, 'keystones-free-20.json'));
    const race = await Promise.all(Array.from({ length: 10 }, () => checkout(request())));
    const hosts = race.map(r => new URL(r.headers.get('location')!).hostname);
    assert.equal(hosts.filter(h => h === 'example.test').length, 1);
    assert.equal(hosts.filter(h => h === 'buy.stripe.com').length, 9);
    console.log('10 concurrent requests for the last slot: 1 free, 9 Stripe');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
