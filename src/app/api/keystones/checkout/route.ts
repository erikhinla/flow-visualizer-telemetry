import { PUBLIC_BASE } from '../../../../lib/fulfil';
import { claimFreePass, offerState } from '../../../../lib/keystones-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const automatedUA = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|slack|discord|linkedin|twitter|curl|wget|python|httpclient|go-http|headless|lighthouse|monitor|uptime/i;

function skipCheckout() {
  return new Response(null, { status: 302, headers: {
    Location: `${PUBLIC_BASE}/keystones`,
    'Cache-Control': 'no-store',
  } });
}

export function HEAD() {
  return skipCheckout();
}

/** While BACK is free, opens the intake with a free pass. Otherwise sends the buyer to the checkout for the current price: $74 for the first 50 real purchases, $347 after. Carries the PROOF code through. */
export async function GET(req: Request) {
  const ua = req.headers.get('user-agent')?.trim();
  if (req.method === 'HEAD' || !ua || automatedUA.test(ua) ||
      req.headers.has('next-router-prefetch') ||
      ['purpose', 'sec-purpose', 'x-moz'].some(name => /\bprefetch\b/i.test(req.headers.get(name) ?? ''))) {
    return skipCheckout();
  }

  const ref = new URL(req.url).searchParams.get('ref') || '';
  const previous = req.headers.get('cookie')?.match(/(?:^|;\s*)ks_claim=([^;]+)/)?.[1] ?? '';
  const claim = await claimFreePass(ref, previous);
  if (claim) {
    const { slot, pass } = claim;
    return new Response(null, { status: 302, headers: {
      Location: `${PUBLIC_BASE}/keystones?session_id=${pass}`,
      'Cache-Control': 'no-store',
      'Set-Cookie': `ks_claim=${slot}:${pass}; HttpOnly; SameSite=Lax; Secure`,
    } });
  }
  const { url } = await offerState();
  const to = /^p1_[acs]_[1-4]{15}$/.test(ref) ? `${url}?client_reference_id=${ref}` : url;
  return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });
}
