import { NextResponse } from 'next/server';
import { ERIK, PUBLIC_BASE, sendMail, verifyStripe, type Mail } from '../../../../lib/fulfil';
import { templated } from '../../../../lib/mail-templates';
import { addEntry, findEntry } from '../../../../lib/fulfil';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORS = {
  'Access-Control-Allow-Origin': 'https://erikhbush.com',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/** Creates a Stripe Checkout Session for RevAnew with the buyer's video URL or pasted transcript in metadata.
 *  Requires STRIPE_SECRET_KEY in the app env. Returns the hosted checkout URL. */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_SECRET_KEY || '';
  if (!secret) {
    return NextResponse.json({ error: 'Checkout is not configured yet.' }, { status: 503, headers: CORS });
  }

  let body: { video_url?: string; transcript?: string; email?: string; name?: string; price?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400, headers: CORS });
  }

  const videoUrl = String(body.video_url || '').trim();
  const transcript = String(body.transcript || '').trim();
  if (!videoUrl && !transcript) {
    return NextResponse.json({ error: 'Add a YouTube link or paste the transcript.' }, { status: 400, headers: CORS });
  }
  if (videoUrl && !/youtube\.com|youtu\.be/i.test(videoUrl)) {
    return NextResponse.json({ error: 'That does not look like a YouTube link.' }, { status: 400, headers: CORS });
  }
  if (transcript.length > 200000) {
    return NextResponse.json({ error: 'The transcript is too long. Paste the spoken text, not a document.' }, { status: 400, headers: CORS });
  }

  const email = String(body.email || '').trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Add an email for the download link.' }, { status: 400, headers: CORS });
  }

  const price = String(body.price || '$27');
  const amount = price === '$0' ? 0 : 2700;

  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('payment_intent_data[amount]', String(amount));
  params.set('payment_intent_data[currency]', 'usd');
  params.set('customer_email', email);
  params.set('metadata[video_url]', videoUrl.slice(0, 500));
  params.set('metadata[transcript]', transcript.slice(0, 180000));
  params.set('metadata[price]', price);
  params.set('metadata[product]', 'revanew');
  params.set('success_url', `${process.env.ERIKHUSB_URL || 'https://erikhbush.com'}/revanew/thanks?session_id={CHECKOUT_SESSION_ID}`);
  params.set('cancel_url', `${process.env.ERIKHUSB_URL || 'https://erikhbush.com'}/revanew`);

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });
  const session = await res.json();
  if (!res.ok) {
    console.error('[revanew-checkout]', session);
    return NextResponse.json({ error: 'Checkout could not start. Try again, or email erikhbush@gmail.com.' }, { status: 502, headers: CORS });
  }
  return NextResponse.json({ url: session.url }, { headers: CORS });
}