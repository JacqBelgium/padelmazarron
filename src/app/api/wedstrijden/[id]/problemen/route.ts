import { NextRequest } from 'next/server'
import { requireWedstrijdAccess } from '@/lib/api-auth'
import { isUuid } from '@/lib/invallers'
import {
  PROBLEEM_MELDINGEN, adminClient, antwoord, een, logProbleemFout, probleemFout, spelerNaam, zonderCache,
  type OpenProbleem, type ProbleemReden,
} from '@/lib/problemen'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

type Params = { params: { id: string } }

type ProbleemRij = {
  id: string
  groep_id: string
  reden: ProbleemReden
  opmerking: string | null
  gemeld_op: string
  aantal_meldingen: number
  gemeld_door_speler_id: string | null
  // An object or a one-element array, depending on how PostgREST reads the relation.
  groepen: unknown
}

type GroepEmbed = { baan_nummer: number; rondes: unknown }
type RondeEmbed = { id: string; ronde_nummer: number; wedstrijd_id: string }

// GET /api/wedstrijden/[id]/problemen: the open court problems of this competition, by round and match.
// Read access: a demo user may read.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    if (!isUuid(params.id)) return probleemFout(PROBLEEM_MELDINGEN.wedstrijdNietGevonden, 404)
    const toegang = await requireWedstrijdAccess(params.id, { lezen: true })
    if (!toegang.ok) return zonderCache(toegang.response)

    const admin = adminClient()
    const { data, error } = await admin
      .from('baan_problemen')
      .select('id, groep_id, reden, opmerking, gemeld_op, aantal_meldingen, gemeld_door_speler_id, groepen!inner(baan_nummer, rondes!inner(id, ronde_nummer, wedstrijd_id))')
      .eq('wedstrijd_id', params.id)
      .eq('status', 'open')
      .eq('groepen.rondes.wedstrijd_id', params.id)
    if (error) {
      logProbleemFout('problems lookup', error)
      return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    }

    // Checked again in code: the match must belong to this competition.
    const rijen = ((data ?? []) as unknown as ProbleemRij[]).flatMap((rij) => {
      const groep = een(rij.groepen as GroepEmbed | GroepEmbed[] | null)
      const ronde = een(groep?.rondes as RondeEmbed | RondeEmbed[] | null)
      return groep && ronde && ronde.wedstrijd_id === params.id ? [{ rij, groep, ronde }] : []
    })

    // Reporter names only: first and last name, never email or phone.
    const spelerIds = Array.from(new Set(rijen.map(({ rij }) => rij.gemeld_door_speler_id).filter((id): id is string => !!id)))
    const namen = new Map<string, string | null>()
    if (spelerIds.length > 0) {
      const { data: spelers, error: spelersFout } = await admin
        .from('spelers')
        .select('id, voornaam, achternaam')
        .in('id', spelerIds)
      if (spelersFout) {
        logProbleemFout('reporter lookup', spelersFout)
        return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
      }
      for (const speler of spelers ?? []) namen.set(speler.id, spelerNaam(speler))
    }

    const problemen: OpenProbleem[] = rijen
      .map(({ rij, groep, ronde }) => ({
        id: rij.id,
        groep_id: rij.groep_id,
        ronde_id: ronde.id,
        ronde_nummer: ronde.ronde_nummer,
        match_nummer: groep.baan_nummer,
        reden: rij.reden,
        opmerking: rij.opmerking,
        gemeld_op: rij.gemeld_op,
        aantal_meldingen: rij.aantal_meldingen,
        gemeld_door_naam: rij.gemeld_door_speler_id ? namen.get(rij.gemeld_door_speler_id) ?? null : null,
      }))
      .sort((a, b) => a.ronde_nummer - b.ronde_nummer || a.match_nummer - b.match_nummer)

    return antwoord({ problemen })
  } catch (fout) {
    logProbleemFout('problems lookup', fout)
    return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
  }
}
