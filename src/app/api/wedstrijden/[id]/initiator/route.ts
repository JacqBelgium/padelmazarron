import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { foutCode } from '@/lib/foutcode'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

// Name of the competition's initiator (wedstrijden.organisator_id -> gebruikers_platform), for the admin
// standings page only. Same access as the other competition routes: an Admin of the competition's
// organization or a Super Admin (not demo). Read with the service role, so it does not depend on the
// RLS of gebruikers_platform. Never used by public pages.
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const toegang = await wedstrijdToegang(params.id)
    if (!toegang.ok) return NextResponse.json({ initiator: null }, { status: 403 })

    const admin = createAdmin(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    const { data: wedstrijd } = await admin
      .from('wedstrijden')
      .select('organisator_id')
      .eq('id', params.id)
      .maybeSingle()
    if (!wedstrijd?.organisator_id) return NextResponse.json({ initiator: null })

    const { data: profiel } = await admin
      .from('gebruikers_platform')
      .select('voornaam, achternaam')
      .eq('id', wedstrijd.organisator_id)
      .maybeSingle()

    const naam = [profiel?.voornaam, profiel?.achternaam]
      .filter((deel): deel is string => typeof deel === 'string' && deel.trim() !== '')
      .map(deel => deel.trim())
      .join(' ')
    return NextResponse.json({ initiator: naam || null })
  } catch (error) {
    console.error('Initiator lookup failed:', foutCode(error))
    return NextResponse.json({ initiator: null }, { status: 500 })
  }
}
