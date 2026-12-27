// Waiting list of a Concept competition: free places, waiting-list players, and the mail to a player the
// Initiator moves up. No automatic move-up: the Initiator decides. Server only.
import type { SupabaseClient } from '@supabase/supabase-js'
import { escapeHtml } from '@/lib/html'
import { isTestCompetitie } from '@/lib/labels'
import { adres, emailPatroon } from '@/lib/mail-ontvangers'

// The consent text version a waiting-list player must have accepted to be moved up without a new invitation.
export const VEREISTE_TEKSTVERSIE = 'v3'

import type { PlaatsVrij } from '@/lib/wachtlijst-weergave'

export type { PlaatsVrij }

type WedstrijdRij = { id: string; naam: string | null; status: string | null; club_id: string | null; max_deelnemers: number | null }

// Logs only the code and the message (at most 200 characters), never an address.
export function logWachtlijstFout(stap: string, fout: unknown) {
  const f = (fout ?? {}) as { code?: unknown; name?: unknown; message?: unknown }
  const code = typeof f.code === 'string' && f.code ? f.code : typeof f.name === 'string' && f.name ? f.name : 'unknown'
  const bericht = typeof f.message === 'string' ? f.message.slice(0, 200) : ''
  console.error(`Waiting list: ${stap} failed:`, code, bericht)
}

// Confirmed participants whose speler is Actief, per competition: the same count as the competition page and the
// schedule route. Throws on a database error.
export async function bevestigdeActieven(admin: SupabaseClient, wedstrijdIds: string[]): Promise<Map<string, number>> {
  const aantallen = new Map(wedstrijdIds.map(id => [id, 0]))
  if (wedstrijdIds.length === 0) return aantallen
  const { data: deelnames, error } = await admin
    .from('deelnames').select('wedstrijd_id, speler_id').in('wedstrijd_id', wedstrijdIds).eq('uitnodiging_status', 'bevestigd')
  if (error) throw error
  const spelerIds = [...new Set((deelnames ?? []).map(d => d.speler_id as string))]
  if (spelerIds.length === 0) return aantallen
  const { data: spelers, error: spelersFout } = await admin.from('spelers').select('id, status').in('id', spelerIds)
  if (spelersFout) throw spelersFout
  const actief = new Set((spelers ?? []).filter(s => s.status === 'Actief').map(s => s.id as string))
  for (const d of deelnames ?? []) {
    if (actief.has(d.speler_id as string)) aantallen.set(d.wedstrijd_id as string, (aantallen.get(d.wedstrijd_id as string) ?? 0) + 1)
  }
  return aantallen
}

// Waiting-list players per competition, counted once per e-mail address. Throws on a database error.
export async function wachtlijstAantallen(admin: SupabaseClient, wedstrijdIds: string[]): Promise<Map<string, number>> {
  const adressen = new Map(wedstrijdIds.map(id => [id, new Set<string>()]))
  if (wedstrijdIds.length === 0) return new Map()
  const { data, error } = await admin.from('uitnodigingen').select('wedstrijd_id, email').in('wedstrijd_id', wedstrijdIds).eq('status', 'wachtlijst')
  if (error) throw error
  for (const rij of data ?? []) {
    const email = adres(rij.email)
    if (email) adressen.get(rij.wedstrijd_id as string)?.add(email)
  }
  return new Map([...adressen].map(([id, set]) => [id, set.size]))
}

// Demo club (clubs.is_demo) or a demo/test competition name: same rule as the court reminders.
export async function demoClubIds(admin: SupabaseClient, clubIds: string[]): Promise<Set<string>> {
  if (clubIds.length === 0) return new Set()
  const { data, error } = await admin.from('clubs').select('id, is_demo').in('id', [...new Set(clubIds)])
  if (error) throw error
  return new Set((data ?? []).filter(c => c.is_demo === true).map(c => c.id as string))
}

// The competitions that need the Initiator: Concept, not demo/test, fewer participants than the maximum, and at
// least one waiting-list player. Throws on a database error.
export async function plaatsVrijOverzicht(admin: SupabaseClient, wedstrijden: WedstrijdRij[]): Promise<Record<string, PlaatsVrij>> {
  const kandidaten = wedstrijden.filter(w => w.status === 'Concept' && !isTestCompetitie(w.naam) && (w.max_deelnemers ?? 0) > 0)
  if (kandidaten.length === 0) return {}
  const demo = await demoClubIds(admin, kandidaten.map(w => w.club_id).filter((id): id is string => !!id))
  const echte = kandidaten.filter(w => !(w.club_id && demo.has(w.club_id)))
  const ids = echte.map(w => w.id)
  const [bezet, wachtend] = await Promise.all([bevestigdeActieven(admin, ids), wachtlijstAantallen(admin, ids)])
  const overzicht: Record<string, PlaatsVrij> = {}
  for (const w of echte) {
    const vrij = (w.max_deelnemers ?? 0) - (bezet.get(w.id) ?? 0)
    const wachtlijst = wachtend.get(w.id) ?? 0
    if (vrij > 0 && wachtlijst > 0) overzicht[w.id] = { naam: w.naam?.trim() || 'Competition', vrij, wachtlijst }
  }
  return overzicht
}

// ── Mail to the player who was moved up ───────────────────

// homeUrl: HOME_APP_URL (basisUrl); without it the mail has no link. Only the player's own first name, no
// contact data of anyone else.
export function nieuweDeelnemerEmail({ voornaam, competitie, homeUrl }: { voornaam: string | null; competitie: string; homeUrl: string | null }) {
  const knop = 'display:inline-block;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:bold;background:#16a34a;color:#ffffff;'
  const html = [
    `<p>Hi${voornaam ? ` ${escapeHtml(voornaam)}` : ''},</p>`,
    `<p>A place became free in ${escapeHtml(competitie)}, and the initiator added you from the waiting list. You are now a participant.</p>`,
    homeUrl
      ? `<p><a href="${escapeHtml(`${homeUrl}/profiel`)}" style="${knop}">Open my profile</a></p>`
      : '<p>Log in to RacketComp to see the details.</p>',
    '<p>Kind regards,<br />The RacketComp team</p>',
  ].join('')
  return { subject: `You are now a participant of ${competitie}`, html }
}

export type Verstuur = (mail: { to: string; subject: string; html: string }) => Promise<{ ok: true } | { ok: false; code: string }>

// Never throws: the player is already a participant. Returns whether the mail went out.
export async function mailNieuweDeelnemer(
  verstuur: Verstuur | null,
  { email, voornaam, competitie, homeUrl }: { email: unknown; voornaam: string | null; competitie: string; homeUrl: string | null },
): Promise<'verstuurd' | 'niet_verstuurd'> {
  try {
    const to = adres(email)
    if (!emailPatroon.test(to)) { logWachtlijstFout('mail', { code: 'no_valid_address' }); return 'niet_verstuurd' }
    if (!verstuur) { logWachtlijstFout('mail', { code: 'not_configured', message: 'RESEND_API_KEY is not set' }); return 'niet_verstuurd' }
    const resultaat = await verstuur({ to, ...nieuweDeelnemerEmail({ voornaam, competitie, homeUrl }) })
    if (!resultaat.ok) { logWachtlijstFout('mail', { code: resultaat.code }); return 'niet_verstuurd' }
    return 'verstuurd'
  } catch {
    logWachtlijstFout('mail', { code: 'send_failed' })
    return 'niet_verstuurd'
  }
}
