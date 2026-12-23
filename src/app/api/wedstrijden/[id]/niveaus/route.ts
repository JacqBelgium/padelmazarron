import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { foutCode } from '@/lib/foutcode'
import { sportVanWedstrijd } from '@/lib/invallers'
import { laadNiveauWeergave, magNiveauZien, type NiveauWeergave } from '@/lib/niveau-deling'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const PAGINA = 1000
const GEEN_CACHE = { 'Cache-Control': 'no-store' }

// Per player of the competition's organization: { bekend, niveau?, label? } for the competition's sport.
// niveau and label only when the player currently shares their level with this club (consent v3, see
// lib/niveau-deling.ts) and the caller is not a Super Admin. Same access as the other competition routes; read with
// the service role. Never returns profile ids, e-mail addresses, the birth year or any other profile data.
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const toegang = await wedstrijdToegang(params.id)
    if (!toegang.ok) return NextResponse.json({ fout: 'Not allowed.' }, { status: toegang.reden === 'niet_ingelogd' ? 401 : 403, headers: GEEN_CACHE })

    const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const { data: wedstrijd } = await admin.from('wedstrijden').select('club_id').eq('id', params.id).maybeSingle()
    if (!wedstrijd?.club_id) return NextResponse.json({ niveaus: {} }, { headers: GEEN_CACHE })

    // Only players of the competition's own organization, in blocks of 1000.
    const spelerIds: string[] = []
    for (let van = 0; ; van += PAGINA) {
      const { data, error } = await admin
        .from('spelers')
        .select('id')
        .eq('club_id', wedstrijd.club_id)
        .order('id')
        .range(van, van + PAGINA - 1)
      if (error) throw error
      for (const s of data ?? []) spelerIds.push(s.id as string)
      if (!data || data.length < PAGINA) break
    }

    const sport = await sportVanWedstrijd(admin, params.id, wedstrijd.club_id)
    const weergave = await laadNiveauWeergave(admin, spelerIds, { sport, clubId: wedstrijd.club_id, magZien: magNiveauZien(toegang.rol) })
    // Built field by field, so nothing else can ever end up in the response.
    const niveaus: Record<string, NiveauWeergave> = {}
    for (const [spelerId, n] of weergave) {
      niveaus[spelerId] = n.niveau !== undefined && n.label ? { bekend: true, niveau: n.niveau, label: n.label } : { bekend: n.bekend }
    }
    return NextResponse.json({ niveaus }, { headers: GEEN_CACHE })
  } catch (error) {
    console.error('Level lookup failed:', foutCode(error))
    return NextResponse.json({ fout: 'Could not load the levels.' }, { status: 500, headers: GEEN_CACHE })
  }
}
