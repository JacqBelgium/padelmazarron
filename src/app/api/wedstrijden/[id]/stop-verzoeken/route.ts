import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { logStopFout, stopSpelers } from '@/lib/stop-verzoeken'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const uuidPatroon = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const antwoord = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

// GET /api/wedstrijden/[id]/stop-verzoeken: { spelers: StopSpeler[] } for an Actief competition: open requests to
// leave (with the player's reason) and handled ones that still have remaining matches.
// GET ...?ronde_id=<uuid>: the same players, only with their matches in that round and without the reason (for the
// round page). Same access as the other competition pages; a demo user may read. Admin pages only.
export async function GET(request: Request, { params }: { params: { id: string } }) {
  try {
    if (!uuidPatroon.test(params.id)) return antwoord({ fout: 'Competition not found.' }, 404)
    const rondeId = new URL(request.url).searchParams.get('ronde_id')
    if (rondeId !== null && !uuidPatroon.test(rondeId)) return antwoord({ fout: 'ronde_id must be a valid id.' }, 400)

    const toegang = await wedstrijdToegang(params.id, { lezen: true })
    if (!toegang.ok) {
      const status = toegang.reden === 'niet_ingelogd' ? 401 : toegang.reden === 'niet_gevonden' ? 404 : 403
      return antwoord({ fout: status === 404 ? 'Competition not found.' : 'Not allowed.' }, status)
    }

    const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const { data: wedstrijd, error } = await admin.from('wedstrijden').select('status').eq('id', params.id).maybeSingle()
    if (error) throw error
    if (wedstrijd?.status !== 'Actief') return antwoord({ spelers: [] })

    const spelers = await stopSpelers(admin, params.id, { metReden: rondeId === null })
    if (rondeId === null) return antwoord({ spelers })
    const inRonde = spelers
      .map(s => ({ ...s, resterend: s.resterend.filter(m => m.ronde_id === rondeId) }))
      .filter(s => s.resterend.length > 0)
    return antwoord({ spelers: inRonde })
  } catch (fout) {
    logStopFout('competition list', fout)
    return antwoord({ fout: 'Could not load the leave requests.' }, 500)
  }
}
