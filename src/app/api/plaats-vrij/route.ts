import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { clubToegang, clubToegangFout } from '@/lib/club-toegang'
import { logWachtlijstFout, plaatsVrijOverzicht } from '@/lib/wachtlijst'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const uuidPatroon = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KOLOMMEN = 'id, naam, status, club_id, max_deelnemers'
const antwoord = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

// GET /api/plaats-vrij: { [wedstrijd_id]: { naam, vrij, wachtlijst } } for the Concept competitions of the user's
// own organization that have a free place and at least one waiting-list player (lib/wachtlijst.ts).
// GET /api/plaats-vrij?wedstrijd_id=<uuid>: the same for one competition, with the access of the competition pages.
// Counts only, never names or addresses. Read access: a demo user may read.
export async function GET(request: Request) {
  try {
    const wedstrijdId = new URL(request.url).searchParams.get('wedstrijd_id')
    if (wedstrijdId !== null) {
      if (!uuidPatroon.test(wedstrijdId)) return antwoord({ fout: 'wedstrijd_id must be a valid id.' }, 400)
      const toegang = await wedstrijdToegang(wedstrijdId, { lezen: true })
      if (!toegang.ok) return antwoord({ fout: 'Not allowed.' }, toegang.reden === 'niet_ingelogd' ? 401 : toegang.reden === 'niet_gevonden' ? 404 : 403)
      const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
      const { data, error } = await admin.from('wedstrijden').select(KOLOMMEN).eq('id', wedstrijdId)
      if (error) throw error
      return antwoord(await plaatsVrijOverzicht(admin, data ?? []))
    }

    const toegang = await clubToegang({ schrijven: false })
    if (!toegang.ok) return clubToegangFout(toegang.reden)
    const { data, error } = await toegang.admin.from('wedstrijden').select(KOLOMMEN).eq('club_id', toegang.clubId).eq('status', 'Concept')
    if (error) throw error
    return antwoord(await plaatsVrijOverzicht(toegang.admin, data ?? []))
  } catch (fout) {
    logWachtlijstFout('free places', fout)
    return antwoord({ fout: 'Could not load the free places.' }, 500)
  }
}
