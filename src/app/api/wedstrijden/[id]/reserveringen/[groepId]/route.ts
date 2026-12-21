import { NextRequest, NextResponse } from 'next/server'
import { requireWedstrijdAccess } from '@/lib/api-auth'
import { isUuid } from '@/lib/invallers'
import {
  MELDINGEN, RESERVERING_KOLOMMEN, adminClient, datumBuitenRonde, laadGroepContext, logReserveringFout,
  reserveringFout, schrijfFout, valideerReservering,
} from '@/lib/baanreservering'
import type { BaanreserveringWijziger } from '@/types/database'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

// Must be part of every write: the history trigger reads these columns, so a write without them would be
// logged under the previous editor's name.
function wijziger(userId: string): BaanreserveringWijziger {
  return { gewijzigd_door: userId, gewijzigd_door_rol: 'beheerder' }
}

type Params = { params: { id: string; groepId: string } }

// PUT /api/wedstrijden/[id]/reserveringen/[groepId]
// { datum, starttijd, locatie_id?, plaats?, baan?, prijs_totaal?, booking_link?, opmerking? }
// Creates or changes the reservation of the match (one per match). Status becomes 'gereserveerd'.
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    if (!isUuid(params.id)) return reserveringFout('Competition not found.', 404)
    const toegang = await requireWedstrijdAccess(params.id)
    if (!toegang.ok) return toegang.response

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return reserveringFout(MELDINGEN.ongeldigeInvoer, 400)
    }

    const admin = adminClient()
    const context = await laadGroepContext(admin, params.id, params.groepId)
    if (!context.ok) return reserveringFout(MELDINGEN.serverfout, 500)
    if (!context.ctx) return reserveringFout(MELDINGEN.wedstrijdNietGevonden, 404)
    const ctx = context.ctx

    const nietToegestaan = schrijfFout(ctx)
    if (nietToegestaan) return nietToegestaan

    const invoer = valideerReservering(body)
    if (!invoer.ok) return reserveringFout(invoer.fout, 400)
    const w = invoer.waarden

    const buitenRonde = datumBuitenRonde(w.datum, ctx.rondeStart, ctx.rondeEind)
    if (buitenRonde) return reserveringFout(buitenRonde, 400)

    // A chosen location must belong to the competition's organization; its name becomes the place.
    let plaats = w.plaats
    if (w.locatie_id) {
      const { data: locatie, error: locatieFout } = await admin
        .from('locaties')
        .select('id, naam')
        .eq('id', w.locatie_id)
        .eq('club_id', ctx.clubId)
        .maybeSingle()
      if (locatieFout) {
        logReserveringFout('location lookup', locatieFout)
        return reserveringFout(MELDINGEN.serverfout, 500)
      }
      if (!locatie) return reserveringFout(MELDINGEN.locatieNietGevonden, 404)
      plaats = locatie.naam
    }

    const { data, error } = await admin
      .from('baanreserveringen')
      .upsert({
        groep_id: ctx.groepId,
        status: 'gereserveerd',
        datum: w.datum,
        starttijd: w.starttijd,
        locatie_id: w.locatie_id,
        plaats,
        baan: w.baan,
        prijs_totaal: w.prijs_totaal,
        booking_link: w.booking_link,
        opmerking: w.opmerking,
        ingevuld_door: 'beheerder',
        gewijzigd_op: new Date().toISOString(),
        ...wijziger(toegang.userId),
      }, { onConflict: 'groep_id' })
      .select(RESERVERING_KOLOMMEN)
      .single()
    if (error || !data) {
      logReserveringFout('save', error)
      return reserveringFout(MELDINGEN.serverfout, 500)
    }
    return NextResponse.json({ reservering: data }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (fout) {
    logReserveringFout('save', fout)
    return reserveringFout(MELDINGEN.serverfout, 500)
  }
}

// DELETE /api/wedstrijden/[id]/reserveringen/[groepId]: cancels the reservation (status 'geannuleerd');
// every other field is kept.
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    if (!isUuid(params.id)) return reserveringFout('Competition not found.', 404)
    const toegang = await requireWedstrijdAccess(params.id)
    if (!toegang.ok) return toegang.response

    const admin = adminClient()
    const context = await laadGroepContext(admin, params.id, params.groepId)
    if (!context.ok) return reserveringFout(MELDINGEN.serverfout, 500)
    if (!context.ctx) return reserveringFout(MELDINGEN.wedstrijdNietGevonden, 404)

    const nietToegestaan = schrijfFout(context.ctx)
    if (nietToegestaan) return nietToegestaan

    const { data, error } = await admin
      .from('baanreserveringen')
      .update({ status: 'geannuleerd', gewijzigd_op: new Date().toISOString(), ...wijziger(toegang.userId) })
      .eq('groep_id', context.ctx.groepId)
      .select(RESERVERING_KOLOMMEN)
      .maybeSingle()
    if (error) {
      logReserveringFout('cancel', error)
      return reserveringFout(MELDINGEN.serverfout, 500)
    }
    if (!data) return reserveringFout(MELDINGEN.geenReservering, 404)
    return NextResponse.json({ reservering: data }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (fout) {
    logReserveringFout('cancel', fout)
    return reserveringFout(MELDINGEN.serverfout, 500)
  }
}
