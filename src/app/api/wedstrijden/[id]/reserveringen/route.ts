import { NextResponse } from 'next/server'
import { requireWedstrijdAccess } from '@/lib/api-auth'
import { isUuid } from '@/lib/invallers'
import {
  MELDINGEN, RESERVERING_KOLOMMEN, adminClient, logReserveringFout, reserveringFout,
} from '@/lib/baanreservering'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

// GET /api/wedstrijden/[id]/reserveringen: every court reservation of the competition's matches,
// cancelled ones included (status tells which). Admins of the organization and the Super Admin;
// a demo user may read.
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    if (!isUuid(params.id)) return reserveringFout('Competition not found.', 404)
    const toegang = await requireWedstrijdAccess(params.id, { lezen: true })
    if (!toegang.ok) return toegang.response

    const admin = adminClient()
    const { data: rondes, error: rondesFout } = await admin
      .from('rondes')
      .select('id')
      .eq('wedstrijd_id', params.id)
    if (rondesFout) {
      logReserveringFout('rounds', rondesFout)
      return reserveringFout(MELDINGEN.serverfout, 500)
    }
    const rondeIds = (rondes ?? []).map((r: { id: string }) => r.id)
    if (rondeIds.length === 0) return NextResponse.json({ reserveringen: [] }, { headers: { 'Cache-Control': 'no-store' } })

    const { data: groepen, error: groepenFout } = await admin
      .from('groepen')
      .select('id')
      .in('ronde_id', rondeIds)
    if (groepenFout) {
      logReserveringFout('matches', groepenFout)
      return reserveringFout(MELDINGEN.serverfout, 500)
    }
    const groepIds = (groepen ?? []).map((g: { id: string }) => g.id)
    if (groepIds.length === 0) return NextResponse.json({ reserveringen: [] }, { headers: { 'Cache-Control': 'no-store' } })

    const { data, error } = await admin
      .from('baanreserveringen')
      .select(RESERVERING_KOLOMMEN)
      .in('groep_id', groepIds)
    if (error) {
      logReserveringFout('list', error)
      return reserveringFout(MELDINGEN.serverfout, 500)
    }
    return NextResponse.json({ reserveringen: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (fout) {
    logReserveringFout('list', fout)
    return reserveringFout(MELDINGEN.serverfout, 500)
  }
}
