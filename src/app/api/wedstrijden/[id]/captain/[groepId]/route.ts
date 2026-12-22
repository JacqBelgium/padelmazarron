import { NextRequest } from 'next/server'
import { requireWedstrijdAccess } from '@/lib/api-auth'
import { laadGroepContext } from '@/lib/baanreservering'
import { isUuid } from '@/lib/invallers'
import {
  CAPTAIN_MELDINGEN, PROBLEEM_MELDINGEN, adminClient, antwoord, een, logProbleemFout, probleemFout, spelerNaam,
  zonderCache, type CaptainKandidaat, type CaptainKeuze, type WijzigCaptainUitkomst,
} from '@/lib/problemen'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

type Params = { params: { id: string; groepId: string } }

type SpelerEmbed = { voornaam: string | null; achternaam: string | null; profiel_id: string | null }
type GroepSpelerRij = {
  speler_id: string
  afwezig: boolean | null
  is_invaller: boolean | null
  vervangt_speler_id: string | null
  spelers: SpelerEmbed | SpelerEmbed[] | null
}
type RondeEmbed = { wedstrijd_id: string }

// GET /api/wedstrijden/[id]/captain/[groepId]: the players of the match who may become captain: not absent and
// without a substitute (substitutes themselves are allowed), the same rule as public.wijzig_captain.
// Read access: a demo user may read.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    if (!isUuid(params.id)) return probleemFout(PROBLEEM_MELDINGEN.wedstrijdNietGevonden, 404)
    const toegang = await requireWedstrijdAccess(params.id, { lezen: true })
    if (!toegang.ok) return zonderCache(toegang.response)
    if (!isUuid(params.groepId)) return probleemFout(CAPTAIN_MELDINGEN.nietGevonden, 404)

    const admin = adminClient()
    const { data, error } = await admin
      .from('groepen')
      .select('id, captain_speler_id, rondes!inner(wedstrijd_id), groep_spelers(speler_id, afwezig, is_invaller, vervangt_speler_id, spelers(voornaam, achternaam, profiel_id))')
      .eq('id', params.groepId)
      .eq('rondes.wedstrijd_id', params.id)
      .maybeSingle()
    if (error) {
      logProbleemFout('match lookup', error)
      return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    }
    const groep = data as unknown as { captain_speler_id: string | null; rondes: RondeEmbed | RondeEmbed[] | null; groep_spelers: GroepSpelerRij[] | null } | null
    // Checked again in code: the match must belong to this competition.
    if (!groep || een(groep.rondes)?.wedstrijd_id !== params.id) return probleemFout(CAPTAIN_MELDINGEN.nietGevonden, 404)

    const rijen = groep.groep_spelers ?? []
    const vervangen = new Set(rijen.map((rij) => rij.vervangt_speler_id).filter((id): id is string => !!id))
    const captainId = groep.captain_speler_id
    const captainRij = captainId ? rijen.find((rij) => rij.speler_id === captainId) : undefined

    const kandidaten: CaptainKandidaat[] = rijen
      .filter((rij) => rij.afwezig !== true && !vervangen.has(rij.speler_id))
      .map((rij) => {
        const speler = een(rij.spelers)
        return {
          speler_id: rij.speler_id,
          naam: spelerNaam(speler) ?? 'Unknown player',
          is_current_captain: rij.speler_id === captainId,
          // Only whether there is a profile; the profile id itself stays on the server.
          heeft_profiel: !!speler?.profiel_id,
          is_invaller: rij.is_invaller === true,
        }
      })
      .sort((a, b) => Number(b.is_current_captain) - Number(a.is_current_captain) || a.naam.localeCompare(b.naam))

    const keuze: CaptainKeuze = {
      kandidaten,
      heeft_captain: !!captainId,
      captain_afwezig: captainRij?.afwezig === true,
      captain_heeft_invaller: !!captainId && vervangen.has(captainId),
    }
    return antwoord(keuze)
  } catch (fout) {
    logProbleemFout('captain candidates', fout)
    return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
  }
}

// The outcome of public.wijzig_captain as a response. The raw outcome is never sent to the browser.
const UITKOMSTEN: Record<Exclude<WijzigCaptainUitkomst, 'gewijzigd'>, { fout: string; status: number }> = {
  niet_gevonden: { fout: CAPTAIN_MELDINGEN.nietGevonden, status: 404 },
  niet_actief: { fout: CAPTAIN_MELDINGEN.nietActief, status: 409 },
  ronde_gesloten: { fout: CAPTAIN_MELDINGEN.rondeGesloten, status: 409 },
  heeft_uitslag: { fout: CAPTAIN_MELDINGEN.heeftUitslag, status: 409 },
  zelfde_captain: { fout: CAPTAIN_MELDINGEN.zelfdeCaptain, status: 409 },
  geen_speler_in_match: { fout: CAPTAIN_MELDINGEN.geenSpelerInMatch, status: 400 },
}

// PUT /api/wedstrijden/[id]/captain/[groepId]  { speler_id }
// Makes this player the captain. All checks, the change, the record in captain_wijzigingen and solving an
// open 'geen_captain_meer' problem happen in one database call. Write access: a demo user gets 403.
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    if (!isUuid(params.id)) return probleemFout(PROBLEEM_MELDINGEN.wedstrijdNietGevonden, 404)
    const toegang = await requireWedstrijdAccess(params.id)
    if (!toegang.ok) return zonderCache(toegang.response)

    const body: unknown = await request.json().catch(() => null)
    const spelerId = (body as { speler_id?: unknown } | null)?.speler_id
    if (!isUuid(spelerId)) return probleemFout(CAPTAIN_MELDINGEN.ongeldigeSpeler, 400)

    const admin = adminClient()
    // The match must belong to this competition; the database function only knows the match.
    const context = await laadGroepContext(admin, params.id, params.groepId)
    if (!context.ok) return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    if (!context.ctx) return probleemFout(CAPTAIN_MELDINGEN.nietGevonden, 404)

    // Read before the change, so a failing lookup never leaves a change without its warning.
    const { data: speler, error: spelerFout } = await admin
      .from('spelers')
      .select('profiel_id')
      .eq('id', spelerId)
      .maybeSingle()
    if (spelerFout) {
      logProbleemFout('player lookup', spelerFout)
      return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    }

    const { data: uitkomst, error } = await admin.rpc('wijzig_captain', {
      p_groep_id: context.ctx.groepId,
      p_nieuw_speler_id: spelerId,
      p_door: toegang.userId,
      p_door_rol: 'beheerder',
    })
    if (error) {
      logProbleemFout('captain change', error)
      return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    }

    if (uitkomst === 'gewijzigd') {
      return antwoord({ ok: true, waarschuwing: speler?.profiel_id ? null : CAPTAIN_MELDINGEN.geenProfiel })
    }
    const fout = typeof uitkomst === 'string' && Object.prototype.hasOwnProperty.call(UITKOMSTEN, uitkomst)
      ? UITKOMSTEN[uitkomst as keyof typeof UITKOMSTEN]
      : undefined
    if (fout) return probleemFout(fout.fout, fout.status)
    logProbleemFout('captain change', { code: 'unexpected_result' })
    return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
  } catch (fout) {
    logProbleemFout('captain change', fout)
    return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
  }
}
