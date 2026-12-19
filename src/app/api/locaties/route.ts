import { NextRequest, NextResponse } from 'next/server'
import { clubToegang, clubToegangFout } from '@/lib/club-toegang'
import {
  LOCATIE_KOLOMMEN, MAX_LOCATIES_PER_CLUB, MELDINGEN, locatieFout, logLocatieFout, valideerLocatie,
} from '@/lib/locaties'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const geenCache = { 'Cache-Control': 'no-store' }

// GET /api/locaties: the locations of the user's own organization, sorted by name.
export async function GET() {
  try {
    const toegang = await clubToegang({ schrijven: false })
    if (!toegang.ok) return clubToegangFout(toegang.reden)

    const { data, error } = await toegang.admin
      .from('locaties')
      .select(LOCATIE_KOLOMMEN)
      .eq('club_id', toegang.clubId)
      .order('naam')
    if (error) {
      logLocatieFout('list', error)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    return NextResponse.json({ locaties: data ?? [] }, { headers: geenCache })
  } catch (fout) {
    logLocatieFout('list', fout)
    return locatieFout(MELDINGEN.serverfout, 500)
  }
}

// POST /api/locaties  { naam, adres?, telefoon?, email?, contactpersoon?, website?, opmerking? }
export async function POST(request: NextRequest) {
  try {
    const toegang = await clubToegang({ schrijven: true })
    if (!toegang.ok) return clubToegangFout(toegang.reden)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return locatieFout(MELDINGEN.ongeldigeInvoer, 400)
    }
    const invoer = valideerLocatie(body, { gedeeltelijk: false })
    if (!invoer.ok) return locatieFout(invoer.fout, 400)

    const { count, error: telFout } = await toegang.admin
      .from('locaties')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', toegang.clubId)
    if (telFout) {
      logLocatieFout('count', telFout)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    if ((count ?? 0) >= MAX_LOCATIES_PER_CLUB) return locatieFout(MELDINGEN.teVeel, 409)

    const { data, error } = await toegang.admin
      .from('locaties')
      .insert({ ...invoer.waarden, club_id: toegang.clubId })
      .select(LOCATIE_KOLOMMEN)
      .single()
    if (error || !data) {
      if (error?.code === '23505') return locatieFout(MELDINGEN.dubbeleNaam, 409)
      logLocatieFout('insert', error)
      return locatieFout(MELDINGEN.serverfout, 500)
    }
    return NextResponse.json({ locatie: data }, { status: 201, headers: geenCache })
  } catch (fout) {
    logLocatieFout('insert', fout)
    return locatieFout(MELDINGEN.serverfout, 500)
  }
}
