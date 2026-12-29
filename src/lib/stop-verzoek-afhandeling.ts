// The Initiator handles a request to leave an Actief competition (public.stop_verzoeken): confirm (the player stopped)
// or decline (the player is asked to stay). Server only, with the service-role client. The routes check access first.
//
// Confirm, in this order; when a later step fails the earlier ones are undone and an error is returned:
//   1. the request open -> afgehandeld, conditionally, so only one call can win;
//   2. the player's deelnames row for this competition -> 'afgemeld';
//   3. the player's invitations for this competition (uitgenodigd, geaccepteerd, wachtlijst) -> 'ingetrokken'.
// Results, points, groep_spelers and sets are never touched. Then one mail to the player (never for a demo or test
// competition); a mail failure never undoes the confirmation. A second call finds the request no longer open and
// changes nothing, so it sends no second mail.
import type { SupabaseClient } from '@supabase/supabase-js'
import { escapeHtml } from '@/lib/html'
import { isTestCompetitie } from '@/lib/labels'
import { adres, emailPatroon } from '@/lib/mail-ontvangers'
import { logStopFout } from '@/lib/stop-verzoeken'
import { demoClubIds } from '@/lib/wachtlijst'

export const INTREKBARE_UITNODIGINGEN = ['uitgenodigd', 'geaccepteerd', 'wachtlijst']

export const AFHANDEL_MELDINGEN = {
  ongeldig: 'Leave request not found.',
  nietGevonden: 'Competition not found.',
  verzoekOnbekend: 'Leave request not found.',
  nietActief: 'Leave requests can only be handled while the competition is active.',
  demo: 'Leave requests cannot be handled in a demo organization.',
  alBevestigd: 'This request was already confirmed.',
  alAfgewezen: 'This request was already declined.',
  ingetrokken: 'The player withdrew this request.',
  nietOpen: 'This request is no longer open.',
  serverfout: 'Could not handle the request. Please try again.',
}

export type MailUitkomst = 'verstuurd' | 'niet_verstuurd' | 'overgeslagen'
export type AfhandelUitkomst =
  | { ok: true; mail?: MailUitkomst }
  | { ok: false; status: number; fout: string }

export type Verstuur = (mail: { to: string; subject: string; html: string }) => Promise<{ ok: true } | { ok: false; code: string }>

const mislukt = (status: number, fout: string): AfhandelUitkomst => ({ ok: false, status, fout })

function nietOpenMelding(status: unknown) {
  if (status === 'afgehandeld') return AFHANDEL_MELDINGEN.alBevestigd
  if (status === 'afgewezen') return AFHANDEL_MELDINGEN.alAfgewezen
  if (status === 'ingetrokken') return AFHANDEL_MELDINGEN.ingetrokken
  return AFHANDEL_MELDINGEN.nietOpen
}

type Wedstrijd = { id: string; naam: string | null; status: string | null; club_id: string | null }
type Verzoek = { id: string; wedstrijd_id: string; speler_id: string; status: string }

// The checks both actions share: the competition exists, is Actief and not of a demo club; the request belongs to it
// and is open. Throws on a database error.
async function laadOpenVerzoek(admin: SupabaseClient, wedstrijdId: string, verzoekId: string): Promise<{ wedstrijd: Wedstrijd; verzoek: Verzoek } | AfhandelUitkomst> {
  const { data: wedstrijd, error: wedstrijdFout } = await admin
    .from('wedstrijden').select('id, naam, status, club_id').eq('id', wedstrijdId).maybeSingle()
  if (wedstrijdFout) throw wedstrijdFout
  if (!wedstrijd) return mislukt(404, AFHANDEL_MELDINGEN.nietGevonden)
  if (wedstrijd.club_id && (await demoClubIds(admin, [wedstrijd.club_id])).has(wedstrijd.club_id)) return mislukt(403, AFHANDEL_MELDINGEN.demo)
  if (wedstrijd.status !== 'Actief') return mislukt(409, AFHANDEL_MELDINGEN.nietActief)

  const { data: verzoek, error: verzoekFout } = await admin
    .from('stop_verzoeken').select('id, wedstrijd_id, speler_id, status').eq('id', verzoekId).maybeSingle()
  if (verzoekFout) throw verzoekFout
  if (!verzoek || verzoek.wedstrijd_id !== wedstrijdId) return mislukt(404, AFHANDEL_MELDINGEN.verzoekOnbekend)
  if (verzoek.status !== 'open') return mislukt(409, nietOpenMelding(verzoek.status))
  return { wedstrijd: wedstrijd as Wedstrijd, verzoek: verzoek as Verzoek }
}

// After a conditional update that changed nothing: another call won. Read the status again for a clear message.
async function verlorenMelding(admin: SupabaseClient, verzoekId: string): Promise<AfhandelUitkomst> {
  const { data, error } = await admin.from('stop_verzoeken').select('status').eq('id', verzoekId).maybeSingle()
  return mislukt(409, error ? AFHANDEL_MELDINGEN.nietOpen : nietOpenMelding(data?.status))
}

// ── The mail to the player ────────────────────────────────

// Only the player's own first name; no contact data and no names of others.
export function gestoptEmail({ voornaam, competitie }: { voornaam: string | null; competitie: string }) {
  const html = [
    `<p>Hi${voornaam ? ` ${escapeHtml(voornaam)}` : ''},</p>`,
    `<p>The initiator confirmed that you left ${escapeHtml(competitie)}. Your results so far stay in the standings.</p>`,
    '<p>Kind regards,<br />The RacketComp team</p>',
  ].join('')
  return { subject: `You left ${competitie}`, html }
}

// Never throws: the confirmation stands whatever happens here.
async function mailGestopt(verstuur: Verstuur | null, { email, voornaam, competitie }: { email: unknown; voornaam: string | null; competitie: string }): Promise<MailUitkomst> {
  try {
    const to = adres(email)
    if (!emailPatroon.test(to)) { logStopFout('mail', { code: 'no_valid_address' }); return 'niet_verstuurd' }
    if (!verstuur) { logStopFout('mail', { code: 'not_configured', message: 'RESEND_API_KEY is not set' }); return 'niet_verstuurd' }
    const resultaat = await verstuur({ to, ...gestoptEmail({ voornaam, competitie }) })
    if (!resultaat.ok) { logStopFout('mail', { code: resultaat.code }); return 'niet_verstuurd' }
    return 'verstuurd'
  } catch {
    logStopFout('mail', { code: 'send_failed' })
    return 'niet_verstuurd'
  }
}

// ── Confirm ───────────────────────────────────────────────

export async function bevestigStopVerzoek(
  admin: SupabaseClient,
  { wedstrijdId, verzoekId, userId, verstuur }: { wedstrijdId: string; verzoekId: string; userId: string; verstuur: Verstuur | null },
): Promise<AfhandelUitkomst> {
  const geladen = await laadOpenVerzoek(admin, wedstrijdId, verzoekId)
  if ('ok' in geladen) return geladen
  const { wedstrijd, verzoek } = geladen

  const { data: speler, error: spelerFout } = await admin
    .from('spelers').select('id, voornaam, email').eq('id', verzoek.speler_id).maybeSingle()
  if (spelerFout) { logStopFout('player lookup', spelerFout); return mislukt(500, AFHANDEL_MELDINGEN.serverfout) }
  const spelerEmail = adres(speler?.email)

  // 1. Claim the request: only one call can move it from 'open' to 'afgehandeld'.
  const nu = new Date().toISOString()
  const { data: geclaimd, error: claimFout } = await admin
    .from('stop_verzoeken')
    .update({ status: 'afgehandeld', afgehandeld_op: nu, afgehandeld_door: userId })
    .eq('id', verzoekId).eq('status', 'open')
    .select('id')
  if (claimFout) { logStopFout('request update', claimFout); return mislukt(500, AFHANDEL_MELDINGEN.serverfout) }
  if ((geclaimd?.length ?? 0) === 0) return verlorenMelding(admin, verzoekId)

  const terugVerzoek = async () => {
    const { error } = await admin.from('stop_verzoeken')
      .update({ status: 'open', afgehandeld_op: null, afgehandeld_door: null })
      .eq('id', verzoekId).eq('status', 'afgehandeld')
    if (error) logStopFout('request restore', error)
  }

  // 2. The participation becomes 'afgemeld'. Nothing to do when there is no row or it already is.
  const { data: deelname, error: deelnameFout } = await admin
    .from('deelnames').select('id, uitnodiging_status')
    .eq('wedstrijd_id', wedstrijdId).eq('speler_id', verzoek.speler_id).maybeSingle()
  if (deelnameFout) { logStopFout('participation lookup', deelnameFout); await terugVerzoek(); return mislukt(500, AFHANDEL_MELDINGEN.serverfout) }
  const vorigeDeelname = deelname && deelname.uitnodiging_status !== 'afgemeld' ? deelname as { id: string; uitnodiging_status: string } : null
  if (vorigeDeelname) {
    const { error } = await admin.from('deelnames').update({ uitnodiging_status: 'afgemeld' })
      .eq('id', vorigeDeelname.id).eq('uitnodiging_status', vorigeDeelname.uitnodiging_status)
    if (error) { logStopFout('participation update', error); await terugVerzoek(); return mislukt(500, AFHANDEL_MELDINGEN.serverfout) }
  }
  const terugDeelname = async () => {
    if (!vorigeDeelname) return
    const { error } = await admin.from('deelnames').update({ uitnodiging_status: vorigeDeelname.uitnodiging_status })
      .eq('id', vorigeDeelname.id).eq('uitnodiging_status', 'afgemeld')
    if (error) logStopFout('participation restore', error)
  }

  // 3. The player's invitations that still count become 'ingetrokken': linked by speler_id, or by the player's
  // address for invitations without one (as the home app matches them).
  const { data: uitnodigingen, error: zoekFout } = await admin
    .from('uitnodigingen').select('id, status, speler_id, email')
    .eq('wedstrijd_id', wedstrijdId).in('status', INTREKBARE_UITNODIGINGEN)
  if (zoekFout) { logStopFout('invitation lookup', zoekFout); await terugDeelname(); await terugVerzoek(); return mislukt(500, AFHANDEL_MELDINGEN.serverfout) }
  const vanSpeler = (uitnodigingen ?? []).filter(u =>
    u.speler_id === verzoek.speler_id || (!u.speler_id && !!spelerEmail && adres(u.email) === spelerEmail)) as { id: string; status: string }[]
  if (vanSpeler.length > 0) {
    const { error } = await admin.from('uitnodigingen').update({ status: 'ingetrokken' })
      .in('id', vanSpeler.map(u => u.id)).in('status', INTREKBARE_UITNODIGINGEN)
    if (error) {
      logStopFout('invitation update', error)
      // The update is one statement, so it changed all or nothing; restore anyway in case it did change rows.
      for (const status of INTREKBARE_UITNODIGINGEN) {
        const ids = vanSpeler.filter(u => u.status === status).map(u => u.id)
        if (ids.length === 0) continue
        const { error: terugFout } = await admin.from('uitnodigingen').update({ status }).in('id', ids).eq('status', 'ingetrokken')
        if (terugFout) logStopFout('invitation restore', terugFout)
      }
      await terugDeelname(); await terugVerzoek()
      return mislukt(500, AFHANDEL_MELDINGEN.serverfout)
    }
  }

  // 4. One mail to the player; never for a test or demo competition (a demo club never gets this far).
  const competitie = wedstrijd.naam?.trim() || 'your competition'
  const mail: MailUitkomst = isTestCompetitie(wedstrijd.naam)
    ? 'overgeslagen'
    : await mailGestopt(verstuur, { email: spelerEmail, voornaam: typeof speler?.voornaam === 'string' ? speler.voornaam.trim() || null : null, competitie })
  return { ok: true, mail }
}

// ── Decline ───────────────────────────────────────────────

// The request becomes 'afgewezen'; nothing else changes and no mail is sent (the player sees it on their profile).
export async function wijsStopVerzoekAf(
  admin: SupabaseClient,
  { wedstrijdId, verzoekId, userId }: { wedstrijdId: string; verzoekId: string; userId: string },
): Promise<AfhandelUitkomst> {
  const geladen = await laadOpenVerzoek(admin, wedstrijdId, verzoekId)
  if ('ok' in geladen) return geladen

  const { data: gewijzigd, error } = await admin
    .from('stop_verzoeken')
    .update({ status: 'afgewezen', afgehandeld_op: new Date().toISOString(), afgehandeld_door: userId })
    .eq('id', verzoekId).eq('status', 'open')
    .select('id')
  if (error) { logStopFout('request decline', error); return mislukt(500, AFHANDEL_MELDINGEN.serverfout) }
  if ((gewijzigd?.length ?? 0) === 0) return verlorenMelding(admin, verzoekId)
  return { ok: true }
}
