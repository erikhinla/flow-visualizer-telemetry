import { PUBLIC_BASE } from '../../../../lib/fulfil';
import { BACK_FREE } from '../../../../lib/keystones-prices';
import { freePass, offerState } from '../../../../lib/keystones-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** While BACK is free, opens the intake with a free pass. Otherwise sends the buyer to the checkout for the current price: $74 for the first 50 real purchases, $347 after. Carries the PROOF code through. */
export async function GET(req: Request) {
  const ref = new URL(req.url).searchParams.get('ref') || '';
  if (BACK_FREE) {
    return new Response(null, { status: 302, headers: { Location: `${PUBLIC_BASE}/keystones?session_id=${freePass(ref)}`, 'Cache-Control': 'no-store' } });
  }
  const { url } = await offerState();
  const to = /^p1_[acs]_[1-4]{15}$/.test(ref) ? `${url}?client_reference_id=${ref}` : url;
  return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });
}
