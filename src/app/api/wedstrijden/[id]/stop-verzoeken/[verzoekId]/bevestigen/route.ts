import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { resendVerstuurder } from '@/lib/herinnering-cron'
import { AFHANDEL_MELDINGEN, bevestigStopVerzoek } from '@/lib/stop-verzoek-afhandeling'
import { logStopFout } from '@/lib/stop-verzoeken'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const uuidPatroon = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const antwoord = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

// POST: the Initiator confirms that the player stopped (lib/stop-verzoek-afhandeling.ts). Same access as the other
// Initiator actions, never in demo. Only for an open request of an Actief competition. { ok, mail }.
export async function POST(_request: Request, { params }: { params: { id: string; verzoekId: string } }) {
  try {
    if (!uuidPatroon.test(params.id)) return antwoord({ fout: AFHANDEL_MELDINGEN.nietGevonden }, 404)
    if (!uuidPatroon.test(params.verzoekId)) return antwoord({ fout: AFHANDEL_MELDINGEN.ongeldig }, 404)

    const toegang = await wedstrijdToegang(params.id)
    if (!toegang.ok) {
      const status = toegang.reden === 'niet_ingelogd' ? 401 : toegang.reden === 'niet_gevonden' ? 404 : 403
      return antwoord({ fout: toegang.reden === 'demo' ? 'Not allowed in demo mode.' : status === 404 ? AFHANDEL_MELDINGEN.nietGevonden : 'Not allowed.' }, status)
    }

    const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const apiKey = process.env.RESEND_API_KEY?.trim()
    const uitkomst = await bevestigStopVerzoek(admin, {
      wedstrijdId: params.id, verzoekId: params.verzoekId, userId: toegang.userId, verstuur: apiKey ? resendVerstuurder(apiKey) : null,
    })
    return uitkomst.ok ? antwoord({ ok: true, mail: uitkomst.mail }) : antwoord({ fout: uitkomst.fout }, uitkomst.status)
  } catch (fout) {
    logStopFout('confirm', fout)
    return antwoord({ fout: AFHANDEL_MELDINGEN.serverfout }, 500)
  }
}
