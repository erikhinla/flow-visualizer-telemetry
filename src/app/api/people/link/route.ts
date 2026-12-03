import { NextResponse } from 'next/server';
import { PUBLIC_BASE } from '../../../../lib/fulfil';
import { emailPeopleLink } from '../../../../lib/people-key';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Public POST: emails the People link to Erik's notify address only. Nobody else can receive it. */
export async function POST() {
  const result = await emailPeopleLink();
  return NextResponse.redirect(`${PUBLIC_BASE}/people?sent=${result}`, 303);
}
