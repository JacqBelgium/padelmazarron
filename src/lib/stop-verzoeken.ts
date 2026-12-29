// Players who asked to leave an Actief competition (public.stop_verzoeken) and their remaining matches. Server only.
// The remaining-matches rule is the same as in the home app's lib/stop-verzoek.ts: change them together.
import type { SupabaseClient } from '@supabase/supabase-js'
import { isTestCompetitie } from '@/lib/labels'
import { volledigeNaam } from '@/lib/mail-ontvangers'
import { OPEN_RONDES, type RestMatch, type StopActie, type StopSpeler } from '@/lib/stop-verzoeken-weergave'
import { demoClubIds } from '@/lib/wachtlijst'

const RESTERENDE_RONDES = ['Open', 'Volledig', 'Gepland']
const PAGINA = 100

export function logStopFout(stap: string, fout: unknown) {
  const f = (fout ?? {}) as { code?: unknown; message?: unknown }
  const code = typeof f.code === 'string' && f.code ? f.code : 'unknown'
  const bericht = typeof f.message === 'string' ? f.message.slice(0, 200) : ''
  console.error(`Leave requests: ${stap} failed:`, code, bericht)
}

async function inStukken<T>(ids: string[], laad: (stuk: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const alles: T[] = []
  for (let i = 0; i < ids.length; i += PAGINA) {
    const { data, error } = await laad(ids.slice(i, i + PAGINA))
    if (error) throw error
    alles.push(...((data ?? []) as T[]))
  }
  return alles
}

// The rule for "stopped": a request with status 'afgehandeld' in this competition AND a deelnames row for it that is
// not 'bevestigd'. A player who was added again after stopping is 'bevestigd' and counts as a participant again.
// Of these player ids, the ones that are 'bevestigd' in this competition. Throws on a database error.
async function bevestigdIn(admin: SupabaseClient, wedstrijdId: string, spelerIds: string[]): Promise<Set<string>> {
  const rijen = await inStukken<{ speler_id: string }>(spelerIds, stuk =>
    admin.from('deelnames').select('speler_id').eq('wedstrijd_id', wedstrijdId).in('speler_id', stuk).eq('uitnodiging_status', 'bevestigd'))
  return new Set(rijen.map(r => r.speler_id))
}

// The players who stopped in this competition, by the rule above. Throws on a database error.
export async function gestopteSpelerIds(admin: SupabaseClient, wedstrijdId: string): Promise<Set<string>> {
  const { data, error } = await admin.from('stop_verzoeken').select('speler_id').eq('wedstrijd_id', wedstrijdId).eq('status', 'afgehandeld')
  if (error) throw error
  const ids = [...new Set((data ?? []).map(r => r.speler_id as string))]
  if (ids.length === 0) return new Set()
  const bevestigd = await bevestigdIn(admin, wedstrijdId, ids)
  return new Set(ids.filter(id => !bevestigd.has(id)))
}

type GroepRij = { id: string; ronde_id: string; baan_nummer: number; status: string | null; captain_speler_id: string | null }
type GroepSpelerRij = { groep_id: string; speler_id: string; is_invaller: boolean | null; afwezig: boolean | null; vervangt_speler_id: string | null }

// The remaining matches per player of one competition: in rounds Open, Volledig or Gepland, without a result (no
// games in sets and groepen.status empty or 'gepland'), where the player is planned (not a substitute), not marked
// absent and has no substitute. Sorted by round and match. Throws on a database error.
export async function resterendeMatches(admin: SupabaseClient, wedstrijdId: string, spelerIds: string[]): Promise<Map<string, RestMatch[]>> {
  const resultaat = new Map<string, RestMatch[]>(spelerIds.map(id => [id, []]))
  if (spelerIds.length === 0) return resultaat

  const { data: rondes, error: rondesFout } = await admin
    .from('rondes').select('id, ronde_nummer, status').eq('wedstrijd_id', wedstrijdId).in('status', RESTERENDE_RONDES)
  if (rondesFout) throw rondesFout
  const rondePerId = new Map((rondes ?? []).map(r => [r.id as string, r as { id: string; ronde_nummer: number; status: string }]))
  if (rondePerId.size === 0) return resultaat

  const groepen = (await inStukken<GroepRij>([...rondePerId.keys()], stuk =>
    admin.from('groepen').select('id, ronde_id, baan_nummer, status, captain_speler_id').in('ronde_id', stuk)))
    .filter(g => !g.status || g.status === 'gepland')
  if (groepen.length === 0) return resultaat
  const groepIds = groepen.map(g => g.id)

  const [spelers, sets] = await Promise.all([
    inStukken<GroepSpelerRij>(groepIds, stuk =>
      admin.from('groep_spelers').select('groep_id, speler_id, is_invaller, afwezig, vervangt_speler_id').in('groep_id', stuk)),
    inStukken<{ groep_id: string; games_team1: number | null; games_team2: number | null }>(groepIds, stuk =>
      admin.from('sets').select('groep_id, games_team1, games_team2').in('groep_id', stuk)),
  ])
  const metGames = new Set(sets.filter(s => s.games_team1 !== null || s.games_team2 !== null).map(s => s.groep_id))

  for (const groep of groepen) {
    if (metGames.has(groep.id)) continue
    const ronde = rondePerId.get(groep.ronde_id)
    if (!ronde) continue
    const inGroep = spelers.filter(s => s.groep_id === groep.id)
    for (const spelerId of spelerIds) {
      const gepland = inGroep.some(s => s.speler_id === spelerId && s.is_invaller !== true && s.afwezig !== true)
      const vervangen = inGroep.some(s => s.is_invaller === true && s.vervangt_speler_id === spelerId)
      if (!gepland || vervangen) continue
      resultaat.get(spelerId)!.push({
        groep_id: groep.id, ronde_id: groep.ronde_id, ronde_nummer: ronde.ronde_nummer, ronde_status: ronde.status,
        baan_nummer: groep.baan_nummer, captain: groep.captain_speler_id === spelerId,
      })
    }
  }
  for (const lijst of resultaat.values()) lijst.sort((a, b) => a.ronde_nummer - b.ronde_nummer || a.baan_nummer - b.baan_nummer)
  return resultaat
}

// The players of one competition with an open request, and those who stopped (a handled request and no longer
// 'bevestigd', see gestopteSpelerIds) while matches remain. One entry per player: an open request wins over a handled
// one; otherwise the newest handled one. With metReden the reason is included (only for the competition page).
// Throws on a database error.
export async function stopSpelers(admin: SupabaseClient, wedstrijdId: string, { metReden }: { metReden: boolean }): Promise<StopSpeler[]> {
  const { data: rijen, error } = await admin
    .from('stop_verzoeken')
    .select('id, speler_id, status, reden, aangevraagd_op')
    .eq('wedstrijd_id', wedstrijdId)
    .in('status', ['open', 'afgehandeld'])
    .order('aangevraagd_op', { ascending: false })
  if (error) throw error

  const perSpeler = new Map<string, { verzoek_id: string; status: 'open' | 'afgehandeld'; reden: string | null; aangevraagd_op: string | null }>()
  for (const rij of rijen ?? []) {
    const id = rij.speler_id as string
    const huidig = perSpeler.get(id)
    if (!huidig || (huidig.status !== 'open' && rij.status === 'open')) {
      perSpeler.set(id, { verzoek_id: rij.id as string, status: rij.status as 'open' | 'afgehandeld', reden: (rij.reden as string | null) ?? null, aangevraagd_op: (rij.aangevraagd_op as string | null) ?? null })
    }
  }
  if (perSpeler.size === 0) return []

  // A handled request of a player who is 'bevestigd' again (added back after stopping) no longer counts.
  const afgehandeld = [...perSpeler].filter(([, v]) => v.status === 'afgehandeld').map(([id]) => id)
  if (afgehandeld.length > 0) {
    const weerBevestigd = await bevestigdIn(admin, wedstrijdId, afgehandeld)
    for (const id of weerBevestigd) perSpeler.delete(id)
  }
  if (perSpeler.size === 0) return []

  const ids = [...perSpeler.keys()]
  const [{ data: spelers, error: spelersFout }, resterend] = await Promise.all([
    admin.from('spelers').select('id, voornaam, achternaam').in('id', ids),
    resterendeMatches(admin, wedstrijdId, ids),
  ])
  if (spelersFout) throw spelersFout
  const naamPerId = new Map((spelers ?? []).map(s => [s.id as string, volledigeNaam(s.voornaam, s.achternaam) ?? 'Unknown player']))

  const lijst: StopSpeler[] = []
  for (const [id, v] of perSpeler) {
    const matches = resterend.get(id) ?? []
    if (v.status === 'afgehandeld' && matches.length === 0) continue
    lijst.push({
      verzoek_id: v.verzoek_id, speler_id: id, naam: naamPerId.get(id) ?? 'Unknown player', status: v.status, aangevraagd_op: v.aangevraagd_op,
      ...(metReden ? { reden: v.reden } : {}), resterend: matches,
    })
  }
  // Open requests first, then by name.
  return lijst.sort((a, b) => (a.status === b.status ? a.naam.localeCompare(b.naam) : a.status === 'open' ? -1 : 1))
}

type WedstrijdRij = { id: string; naam: string | null; status: string | null; club_id: string | null }

// The Action needed lines: Actief competitions, not demo/test, with an open request or a handled player who still has
// matches in an open round (Open or Volledig). Names and counts only. Throws on a database error.
export async function stopActieOverzicht(admin: SupabaseClient, wedstrijden: WedstrijdRij[]): Promise<Record<string, StopActie>> {
  const kandidaten = wedstrijden.filter(w => w.status === 'Actief' && !isTestCompetitie(w.naam))
  if (kandidaten.length === 0) return {}
  const demo = await demoClubIds(admin, kandidaten.map(w => w.club_id).filter((id): id is string => !!id))
  const overzicht: Record<string, StopActie> = {}
  for (const w of kandidaten) {
    if (w.club_id && demo.has(w.club_id)) continue
    const spelers = await stopSpelers(admin, w.id, { metReden: false })
    const open = spelers.filter(s => s.status === 'open').map(s => s.naam)
    const gestopt = spelers
      .filter(s => s.status === 'afgehandeld')
      .map(s => ({ naam: s.naam, aantal: s.resterend.filter(m => OPEN_RONDES.includes(m.ronde_status)).length }))
      .filter(s => s.aantal > 0)
    if (open.length > 0 || gestopt.length > 0) overzicht[w.id] = { naam: w.naam?.trim() || 'Competition', open, gestopt }
  }
  return overzicht
}
