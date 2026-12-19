import { NextRequest, NextResponse } from 'next/server'
import { clubToegang, clubToegangFout } from '@/lib/club-toegang'
import { isUuid } from '@/lib/invallers'
import {
  LOCATIE_KOLOMMEN, MELDINGEN, locatieFout, logLocatieFout, ontbrekendVerplichtVeld, valideerLocatie,
} from '@/lib/locaties'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const geenCache = { 'Cache-Control': 'no-store' }

// PATCH /api/locaties/[id]: changes the fields present in the body. A location of another
// organization answers exactly like one that does not exist (404).
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const toegang = await clubToegang({ schrijven: true })
    if (!toegang.ok) return clubToegangFout(toegang.reden)
    if (!isUuid(params.id)) return locatieFout(MELDINGEN.nietGevonden, 404)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return locatieFout(MELDINGEN.ongeldigeInvoer, 400)
    }
    const invoer = valideerLocatie(body, { gedeeltelijk: true })
    if (!invoer.ok) return locatieFout(invoer.fout, 400)
    if (Object.keys(invoer.waarden).length === 0) return locatieFout(MELDINGEN.nietsTeWijzigen, 400)

    // Required fields are checked on the final values: the stored location plus this change.
    const { data: bestaand, error: zoekFout } = await toegang.admin
      .from('locaties')
      .select('naam, adres, telefoon, email')
      .eq('id', params.id)
      .eq('club_id', toegang.clubId)
      .maybeSingle()
    if (zoekFout) {
      logLocatieFout('lookup', zoekFout)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    if (!bestaand) return locatieFout(MELDINGEN.nietGevonden, 404)
    const ontbreekt = ontbrekendVerplichtVeld({ ...bestaand, ...invoer.waarden })
    if (ontbreekt) return locatieFout(ontbreekt, 400)

    const { data, error } = await toegang.admin
      .from('locaties')
      .update({ ...invoer.waarden, gewijzigd_op: new Date().toISOString() })
      .eq('id', params.id)
      .eq('club_id', toegang.clubId)
      .select(LOCATIE_KOLOMMEN)
      .maybeSingle()
    if (error) {
      if (error.code === '23505') return locatieFout(MELDINGEN.dubbeleNaam, 409)
      logLocatieFout('update', error)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    if (!data) return locatieFout(MELDINGEN.nietGevonden, 404)
    return NextResponse.json({ locatie: data }, { headers: geenCache })
  } catch (fout) {
    logLocatieFout('update', fout)
    return locatieFout(MELDINGEN.serverfout, 500)
  }
}

// DELETE /api/locaties/[id]: refused while the location belongs to an active competition.
// Links to other competitions are removed by cascade.
export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const toegang = await clubToegang({ schrijven: true })
    if (!toegang.ok) return clubToegangFout(toegang.reden)
    if (!isUuid(params.id)) return locatieFout(MELDINGEN.nietGevonden, 404)
    const admin = toegang.admin

    const { data: locatie, error: zoekFout } = await admin
      .from('locaties')
      .select('id')
      .eq('id', params.id)
      .eq('club_id', toegang.clubId)
      .maybeSingle()
    if (zoekFout) {
      logLocatieFout('lookup', zoekFout)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    if (!locatie) return locatieFout(MELDINGEN.nietGevonden, 404)

    const { data: koppelingen, error: koppelFout } = await admin
      .from('wedstrijd_locaties')
      .select('wedstrijd_id')
      .eq('locatie_id', params.id)
    if (koppelFout) {
      logLocatieFout('links', koppelFout)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    const wedstrijdIds = [...new Set((koppelingen ?? []).map((k: { wedstrijd_id: string }) => k.wedstrijd_id))]
    if (wedstrijdIds.length > 0) {
      const { count, error: actiefFout } = await admin
        .from('wedstrijden')
        .select('id', { count: 'exact', head: true })
        .in('id', wedstrijdIds)
        .eq('status', 'Actief')
      if (actiefFout) {
        logLocatieFout('active check', actiefFout)
        return locatieFout(MELDINGEN.serverfout, 500)
      }
      if ((count ?? 0) > 0) return locatieFout(MELDINGEN.inGebruik, 409)
    }

    const { data: verwijderd, error } = await admin
      .from('locaties')
      .delete()
      .eq('id', params.id)
      .eq('club_id', toegang.clubId)
      .select('id')
    if (error) {
      logLocatieFout('delete', error)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    if (!verwijderd || verwijderd.length === 0) return locatieFout(MELDINGEN.nietGevonden, 404)
    return NextResponse.json({ ok: true }, { headers: geenCache })
  } catch (fout) {
    logLocatieFout('delete', fout)
    return locatieFout(MELDINGEN.serverfout, 500)
  }
}
