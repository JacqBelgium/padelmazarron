import { NextRequest } from 'next/server'
import { requireWedstrijdAccess } from '@/lib/api-auth'
import { laadGroepContext } from '@/lib/baanreservering'
import { isUuid } from '@/lib/invallers'
import { PROBLEEM_MELDINGEN, adminClient, antwoord, logProbleemFout, probleemFout, zonderCache } from '@/lib/problemen'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

type Params = { params: { id: string; probleemId: string } }

// PATCH /api/wedstrijden/[id]/problemen/[probleemId]: marks an open problem as solved. No body.
// Write access: a demo user gets 403.
export async function PATCH(_request: NextRequest, { params }: Params) {
  try {
    if (!isUuid(params.id)) return probleemFout(PROBLEEM_MELDINGEN.wedstrijdNietGevonden, 404)
    const toegang = await requireWedstrijdAccess(params.id)
    if (!toegang.ok) return zonderCache(toegang.response)
    if (!isUuid(params.probleemId)) return probleemFout(PROBLEEM_MELDINGEN.probleemNietGevonden, 404)

    const admin = adminClient()
    const { data: probleem, error } = await admin
      .from('baan_problemen')
      .select('id, groep_id, status')
      .eq('id', params.probleemId)
      .eq('wedstrijd_id', params.id)
      .maybeSingle()
    if (error) {
      logProbleemFout('problem lookup', error)
      return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    }
    if (!probleem) return probleemFout(PROBLEEM_MELDINGEN.probleemNietGevonden, 404)

    // The match too must belong to this competition.
    const context = await laadGroepContext(admin, params.id, probleem.groep_id)
    if (!context.ok) return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    if (!context.ctx) return probleemFout(PROBLEEM_MELDINGEN.probleemNietGevonden, 404)

    if (probleem.status !== 'open') return probleemFout(PROBLEEM_MELDINGEN.nietOpen, 409)

    // Only while it is still open, so a problem solved in the meantime gives 409 as well. gewijzigd_door and
    // gewijzigd_door_rol are read by the history trigger.
    const { data: opgelost, error: updateFout } = await admin
      .from('baan_problemen')
      .update({
        status: 'opgelost',
        opgelost_op: new Date().toISOString(),
        gewijzigd_door: toegang.userId,
        gewijzigd_door_rol: 'beheerder',
      })
      .eq('id', probleem.id)
      .eq('status', 'open')
      .select('id, status, opgelost_op')
      .maybeSingle()
    if (updateFout) {
      logProbleemFout('problem solve', updateFout)
      return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    }
    if (!opgelost) return probleemFout(PROBLEEM_MELDINGEN.nietOpen, 409)

    return antwoord({ probleem: { id: opgelost.id, status: opgelost.status, opgelost_op: opgelost.opgelost_op } })
  } catch (fout) {
    logProbleemFout('problem solve', fout)
    return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
  }
}
