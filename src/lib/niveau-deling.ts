// Which players' levels a caller may SEE, as a number. Server only, service-role client.
//
// A level is shown only when all of these hold:
// - the caller is the Initiator or a club admin of the competition's club (gebruikers.rol 'beheerder'); a Super
//   Admin (rol 'admin') never sees the number, only known / unknown;
// - the sport is padel (the only sport with a level scale and labels);
// - the player's CURRENT consent for (profiel_id, doel 'niveau_delen_organisatie', club_id = the competition's
//   club) is the newest row by tijdstip in toestemmingen, with gegeven = true AND tekstversie = 'v3'.
// Everyone else gets only whether the level is known. Never log a level, a profile id or an e-mail address.
import type { SupabaseClient } from '@supabase/supabase-js'
import { laadNiveausMetProfiel } from '@/lib/invallers'
import { padelNiveauLabel } from '@/lib/niveaus'

export const NIVEAU_DOEL = 'niveau_delen_organisatie'
// The consent text version that covers showing the level (home: TEKSTVERSIE). A later text needs a new version
// here once its wording has been checked.
export const NIVEAU_TEKSTVERSIE = 'v3'

// What a client may get per player. niveau and label only when the level may be shown.
export type NiveauWeergave = { bekend: boolean; niveau?: number; label?: string }

export function magNiveauZien(rol: string) {
  return rol === 'beheerder'
}

function logDelingFout(stap: string, fout: unknown) {
  const f = (fout ?? {}) as { code?: unknown; message?: unknown }
  const code = typeof f.code === 'string' && f.code ? f.code : 'unknown'
  const bericht = typeof f.message === 'string' ? f.message.slice(0, 200) : ''
  console.error(`Level sharing: ${stap} failed:`, code, bericht)
}

type ToestemmingRij = { profiel_id: string; club_id: string; gegeven: boolean; tekstversie: string | null; tijdstip: string }

// The newest row per profile decides. Rows of other clubs or other purposes never count.
export function deeltNiveau(rijen: ToestemmingRij[], clubId: string): Set<string> {
  const nieuwste = new Map<string, ToestemmingRij>()
  for (const rij of rijen) {
    if (rij.club_id !== clubId) continue
    const huidig = nieuwste.get(rij.profiel_id)
    if (!huidig || Date.parse(rij.tijdstip) > Date.parse(huidig.tijdstip)) nieuwste.set(rij.profiel_id, rij)
  }
  const gedeeld = new Set<string>()
  for (const [profielId, rij] of nieuwste) if (rij.gegeven === true && rij.tekstversie === NIVEAU_TEKSTVERSIE) gedeeld.add(profielId)
  return gedeeld
}

// Profile ids that currently share their level with this club. Throws on a database error.
export async function gedeeldeProfielen(admin: SupabaseClient, profielIds: string[], clubId: string): Promise<Set<string>> {
  const rijen: ToestemmingRij[] = []
  const uniek = [...new Set(profielIds)]
  for (let i = 0; i < uniek.length; i += 100) {
    const { data, error } = await admin
      .from('toestemmingen')
      .select('profiel_id, club_id, gegeven, tekstversie, tijdstip')
      .eq('doel', NIVEAU_DOEL)
      .eq('club_id', clubId)
      .in('profiel_id', uniek.slice(i, i + 100))
      .order('tijdstip', { ascending: false })
    if (error) throw error
    rijen.push(...((data ?? []) as ToestemmingRij[]))
  }
  return deeltNiveau(rijen, clubId)
}

// Per speler id: known or not, plus number and label when the caller may see them. When the consent lookup
// fails, nobody's number is shown (the safe default) and only the error code and message are logged.
export async function laadNiveauWeergave(admin: SupabaseClient, spelerIds: string[], opties: { sport: string; clubId: string; magZien: boolean }):
  Promise<Map<string, NiveauWeergave>> {
  return weergaveUit(admin, await laadNiveausMetProfiel(admin, spelerIds, opties.sport), opties)
}

// The same for levels already loaded with laadNiveausMetProfiel.
export async function weergaveUit(admin: SupabaseClient, niveaus: Map<string, { profielId: string | null; niveau: number | null }>, opties: { sport: string; clubId: string; magZien: boolean }):
  Promise<Map<string, NiveauWeergave>> {
  let gedeeld = new Set<string>()
  if (opties.magZien && opties.sport === 'padel') {
    const profielIds = [...niveaus.values()].filter(n => n.niveau !== null && n.profielId).map(n => n.profielId as string)
    try { gedeeld = await gedeeldeProfielen(admin, profielIds, opties.clubId) } catch (fout) { logDelingFout('consent lookup', fout) }
  }
  const uit = new Map<string, NiveauWeergave>()
  for (const [spelerId, n] of niveaus) {
    const label = n.niveau !== null && n.profielId && gedeeld.has(n.profielId) ? padelNiveauLabel(n.niveau) : null
    uit.set(spelerId, label ? { bekend: true, niveau: n.niveau as number, label } : { bekend: n.niveau !== null })
  }
  return uit
}

// The visible level of one player out of laadNiveauWeergave, or null.
export function zichtbaarNiveau(weergave: NiveauWeergave | undefined): { niveau: number; label: string } | null {
  return weergave?.niveau !== undefined && weergave.label ? { niveau: weergave.niveau, label: weergave.label } : null
}
