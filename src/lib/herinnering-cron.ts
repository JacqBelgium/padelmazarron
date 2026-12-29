// Court reservation reminders, server side: load the data, claim, send and record. Server only (service role).
// The decisions are in lib/baan-herinneringen.ts (pure); the texts in lib/herinnering-email.ts.
//
// No double sends: every mail is CLAIMED in baan_herinneringen before it is sent, on the unique key
// (wedstrijd_id, ronde_nummer, match_nummer, type). A new row is inserted with ON CONFLICT DO NOTHING; a retry
// (mislukt, or a stale 'bezig') is updated only while the row still has the status, pogingen and geclaimd_op
// that were read. Only the run whose insert or update returned the row sends.
//
// Never log or return an e-mail address: log only error codes and messages (max 200 characters).
import type { SupabaseClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import {
  CAPTAIN_DAGEN, markeerHerinnerd, type CaptainMail, type HerinneringInvoer, type HerinneringPlan, type HerinneringRij,
  type HerinneringSleutel, type HerinneringStatus, type InitiatorMail, type MatchInvoer, type OntvangerRol, type Overslag,
} from '@/lib/baan-herinneringen'
import { afzender, captainHerinneringEmail, initiatorSamenvattingEmail } from '@/lib/herinnering-email'
import { mailOntvangers, type MailOntvangers } from '@/lib/mail-ontvangers'

const CONFLICT = 'wedstrijd_id,ronde_nummer,match_nummer,type'
const STUK = 100

export function logHerinneringFout(stap: string, fout: unknown) {
  const f = (fout ?? {}) as { code?: unknown; message?: unknown }
  const code = typeof f.code === 'string' && f.code ? f.code : 'unknown'
  const bericht = typeof f.message === 'string' ? f.message.slice(0, 200) : ''
  console.error(`Court reminders: ${stap} failed:`, code, bericht)
}

// 'yyyy-mm-dd' plus n days.
export function plusDagen(datum: string, n: number) {
  const [j, m, d] = datum.split('-').map(Number)
  return new Date(Date.UTC(j, m - 1, d + n)).toISOString().slice(0, 10)
}

// 'jan@example.org' -> 'j***@example.org'. For the dry run only.
export function maskeer(email: string) {
  const [naam, domein] = email.split('@')
  return domein ? `${naam.slice(0, 1)}***@${domein}` : '***'
}

function stukken<T>(lijst: T[]): T[][] {
  const uit: T[][] = []
  for (let i = 0; i < lijst.length; i += STUK) uit.push(lijst.slice(i, i + STUK))
  return uit
}

function een<T>(waarde: T | T[] | null | undefined): T | null {
  return Array.isArray(waarde) ? waarde[0] ?? null : waarde ?? null
}

// ── Loading ───────────────────────────────────────────────

type SetRij = {
  set_nummer: number; team1_speler1_id: string; team1_speler2_id: string; team2_speler1_id: string; team2_speler2_id: string
  games_team1: number | null; games_team2: number | null
}
type GroepRij = {
  id: string; ronde_id: string; baan_nummer: number; status: string | null; captain_speler_id: string | null
  sets: SetRij[] | null
  groep_spelers: { speler_id: string; is_invaller: boolean | null; vervangt_speler_id: string | null }[] | null
}

// Everything planHerinneringen needs: Actief competitions (optionally one), their clubs, the rounds that end
// within the captain window, their matches with sets and substitutes, the players in them, the reservations and
// the existing reminder rows. Throws on a database error.
export async function laadHerinneringInvoer(admin: SupabaseClient, { vandaag, nu, wedstrijdId }: { vandaag: string; nu: string; wedstrijdId?: string }): Promise<HerinneringInvoer> {
  const leeg: HerinneringInvoer = { vandaag, nu, clubs: [], wedstrijden: [], rondes: [], matches: [], spelers: [], reserveringen: [], herinneringen: [] }

  let wq = admin.from('wedstrijden').select('id, naam, status, club_id').eq('status', 'Actief')
  if (wedstrijdId) wq = wq.eq('id', wedstrijdId)
  const { data: wedstrijden, error: wFout } = await wq
  if (wFout) throw wFout
  if (!wedstrijden?.length) return leeg

  const wedstrijdIds = wedstrijden.map((w) => w.id as string)
  const clubIds = Array.from(new Set(wedstrijden.map((w) => w.club_id as string)))
  const { data: clubs, error: cFout } = await admin.from('clubs').select('id, is_demo').in('id', clubIds)
  if (cFout) throw cFout

  const rondes: HerinneringInvoer['rondes'] = []
  for (const ids of stukken(wedstrijdIds)) {
    const { data, error } = await admin
      .from('rondes')
      .select('id, wedstrijd_id, ronde_nummer, status, start_datum, eind_datum')
      .in('wedstrijd_id', ids)
      .in('status', ['Open', 'Gepland'])
      .gte('eind_datum', vandaag)
      .lte('eind_datum', plusDagen(vandaag, CAPTAIN_DAGEN))
    if (error) throw error
    rondes.push(...((data ?? []) as HerinneringInvoer['rondes']))
  }
  const basis = { ...leeg, clubs: (clubs ?? []) as HerinneringInvoer['clubs'], wedstrijden: wedstrijden as HerinneringInvoer['wedstrijden'] }
  if (rondes.length === 0) return basis

  const matches: MatchInvoer[] = []
  for (const ids of stukken(rondes.map((r) => r.id))) {
    const { data, error } = await admin
      .from('groepen')
      .select('id, ronde_id, baan_nummer, status, captain_speler_id, sets(set_nummer, team1_speler1_id, team1_speler2_id, team2_speler1_id, team2_speler2_id, games_team1, games_team2), groep_spelers(speler_id, is_invaller, vervangt_speler_id)')
      .in('ronde_id', ids)
    if (error) throw error
    for (const g of (data ?? []) as unknown as GroepRij[]) {
      const sets = g.sets ?? []
      const set = sets.find((s) => s.set_nummer === 1) ?? sets[0] ?? null
      matches.push({
        id: g.id, ronde_id: g.ronde_id, baan_nummer: g.baan_nummer, status: g.status, captain_speler_id: g.captain_speler_id,
        heeft_games: sets.some((s) => s.games_team1 !== null || s.games_team2 !== null),
        teams: set ? { team1: [set.team1_speler1_id, set.team1_speler2_id], team2: [set.team2_speler1_id, set.team2_speler2_id] } : null,
        invallers: (g.groep_spelers ?? []).filter((s) => s.is_invaller).map((s) => ({ speler_id: s.speler_id, vervangt_speler_id: s.vervangt_speler_id })),
      })
    }
  }

  const spelerIds = Array.from(new Set(matches.flatMap((m) => [
    ...(m.captain_speler_id ? [m.captain_speler_id] : []),
    ...(m.teams ? [...m.teams.team1, ...m.teams.team2] : []),
    ...m.invallers.map((i) => i.speler_id),
  ])))
  const spelers: HerinneringInvoer['spelers'] = []
  for (const ids of stukken(spelerIds)) {
    const { data, error } = await admin.from('spelers').select('id, voornaam, achternaam, email, profiel_id').in('id', ids)
    if (error) throw error
    spelers.push(...((data ?? []) as HerinneringInvoer['spelers']))
  }

  // The captains' participation: a captain who is no longer 'bevestigd' (stopped) gets no captain reminder.
  const captainIds = Array.from(new Set(matches.map((m) => m.captain_speler_id).filter((id): id is string => !!id)))
  const metRondes = new Set(rondes.map((r) => r.wedstrijd_id))
  const deelnames: NonNullable<HerinneringInvoer['deelnames']> = []
  for (const ids of stukken(captainIds)) {
    const { data, error } = await admin.from('deelnames').select('wedstrijd_id, speler_id, uitnodiging_status').in('speler_id', ids)
    if (error) throw error
    deelnames.push(...((data ?? []) as NonNullable<HerinneringInvoer['deelnames']>).filter((d) => metRondes.has(d.wedstrijd_id)))
  }

  const reserveringen: HerinneringInvoer['reserveringen'] = []
  for (const ids of stukken(matches.map((m) => m.id))) {
    const { data, error } = await admin.from('baanreserveringen').select('groep_id, status').in('groep_id', ids)
    if (error) throw error
    reserveringen.push(...((data ?? []) as HerinneringInvoer['reserveringen']))
  }

  const rondeNummers = Array.from(new Set(rondes.map((r) => r.ronde_nummer)))
  const herinneringen: HerinneringRij[] = []
  for (const ids of stukken(Array.from(new Set(rondes.map((r) => r.wedstrijd_id))))) {
    const { data, error } = await admin
      .from('baan_herinneringen')
      .select('wedstrijd_id, ronde_nummer, match_nummer, type, status, pogingen, geclaimd_op')
      .in('wedstrijd_id', ids)
      .in('ronde_nummer', rondeNummers)
    if (error) throw error
    herinneringen.push(...((data ?? []) as HerinneringRij[]))
  }

  return { ...basis, rondes, matches, spelers, reserveringen, herinneringen, deelnames }
}

// ── Sending ───────────────────────────────────────────────

export type Verstuurder = (bericht: { to: string; subject: string; html: string }) => Promise<{ ok: true } | { ok: false; code: string }>

const wacht = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// One mail, no CC or BCC, with one more attempt when Resend asks to slow down (as in the home app).
// Never throws; the error code only, because Resend's message can contain the address.
export function resendVerstuurder(apiKey: string): Verstuurder {
  const resend = new Resend(apiKey)
  return async ({ to, subject, html }) => {
    try {
      const bericht = { from: afzender(), to, subject, html }
      let { error } = await resend.emails.send(bericht)
      if (error?.name === 'rate_limit_exceeded') {
        await wacht(1100)
        ;({ error } = await resend.emails.send(bericht))
      }
      return error ? { ok: false, code: error.name || 'send_failed' } : { ok: true }
    } catch {
      return { ok: false, code: 'send_failed' }
    }
  }
}

// ── Claiming ──────────────────────────────────────────────

function sleutelTekst(s: { wedstrijd_id: string; ronde_nummer: number; match_nummer: number; type: string }) {
  return `${s.wedstrijd_id}|${s.ronde_nummer}|${s.match_nummer}|${s.type}`
}

function opSleutel<Q extends { eq: (kolom: string, waarde: unknown) => Q }>(query: Q, s: HerinneringSleutel): Q {
  return query.eq('wedstrijd_id', s.wedstrijd_id).eq('ronde_nummer', s.ronde_nummer).eq('match_nummer', s.match_nummer).eq('type', s.type)
}

// Claims one reminder for this run: a new row, or the existing row exactly as it was read. True when this run won.
async function claim(admin: SupabaseClient, s: HerinneringSleutel, gelezen: HerinneringRij | undefined, poging: number, rol: OntvangerRol, nu: string): Promise<boolean> {
  const velden = { ronde_id: s.ronde_id, groep_id: s.groep_id, ontvanger_rol: rol, status: 'bezig' as HerinneringStatus, pogingen: poging, geclaimd_op: nu, reden: null, verstuurd_op: null }
  if (!gelezen) {
    const { data, error } = await admin
      .from('baan_herinneringen')
      .upsert({ wedstrijd_id: s.wedstrijd_id, ronde_nummer: s.ronde_nummer, match_nummer: s.match_nummer, type: s.type, ...velden }, { onConflict: CONFLICT, ignoreDuplicates: true })
      .select('id')
    if (error) { logHerinneringFout('claim', error); return false }
    return (data ?? []).length === 1
  }
  const { data, error } = await opSleutel(admin.from('baan_herinneringen').update(velden), s)
    .eq('status', gelezen.status)
    .eq('pogingen', gelezen.pogingen)
    .eq('geclaimd_op', gelezen.geclaimd_op)
    .select('id')
  if (error) { logHerinneringFout('reclaim', error); return false }
  return (data ?? []).length === 1
}

// Records the outcome of a claimed reminder, only while this run still holds the claim.
async function rond(admin: SupabaseClient, s: HerinneringSleutel, poging: number, status: HerinneringStatus, reden: string | null, nu: string) {
  const { error } = await opSleutel(admin.from('baan_herinneringen').update({
    status, reden, verstuurd_op: status === 'verstuurd' ? nu : null,
  }), s).eq('status', 'bezig').eq('pogingen', poging)
  if (error) logHerinneringFout('record outcome', error)
}

// A skipped captain reminder (no captain or no address), saved as final.
async function slaOverslagOp(admin: SupabaseClient, o: Overslag, gelezen: HerinneringRij | undefined, nu: string) {
  if (!o.sleutel || !o.poging) return
  if (!(await claim(admin, o.sleutel, gelezen, o.poging, 'captain', nu))) return
  await rond(admin, o.sleutel, o.poging, 'overgeslagen', o.reden, nu)
}

// ── The real run ──────────────────────────────────────────

type PerType = { captain_4d: number; initiator_2d: number }
const nul = (): PerType => ({ captain_4d: 0, initiator_2d: 0 })

export interface RunResultaat {
  datum: string
  gepland: PerType // initiator_2d: summaries (competitions), not recipients
  verstuurd: PerType
  mislukt: PerType
  niet_geclaimd: PerType // another run held or finished the claim
  uitgesteld: number // not started because the time budget ran out; picked up on the next run
  overgeslagen: Record<string, number>
}

export async function voerHerinneringenUit(admin: SupabaseClient, invoer: HerinneringInvoer, plan: HerinneringPlan, opties: {
  verstuur: Verstuurder; homeUrl: string | null; appUrl: string | null; deadline: number; ontvangers?: typeof mailOntvangers
}): Promise<RunResultaat> {
  const zoek = opties.ontvangers ?? mailOntvangers
  const nu = invoer.nu
  const gelezen = new Map(invoer.herinneringen.map((r) => [sleutelTekst(r), r]))
  const uit: RunResultaat = { datum: invoer.vandaag, gepland: nul(), verstuurd: nul(), mislukt: nul(), niet_geclaimd: nul(), uitgesteld: 0, overgeslagen: {} }
  const telOver = (reden: string) => { uit.overgeslagen[reden] = (uit.overgeslagen[reden] ?? 0) + 1 }
  const captainMails = plan.mails.filter((m): m is CaptainMail => m.type === 'captain_4d')
  const samenvattingen = plan.mails.filter((m): m is InitiatorMail => m.type === 'initiator_2d')
  uit.gepland = { captain_4d: captainMails.length, initiator_2d: samenvattingen.length }

  for (const o of plan.overgeslagen) {
    telOver(o.reden)
    if (o.opslaan && o.sleutel) await slaOverslagOp(admin, o, gelezen.get(sleutelTekst(o.sleutel)), nu)
  }

  // The Initiator per competition, looked up once; also used for the name in the no-profile captain text.
  const ontvangersCache = new Map<string, MailOntvangers | null>()
  async function ontvangersVan(wedstrijdId: string, clubId: string) {
    if (!ontvangersCache.has(wedstrijdId)) {
      try { ontvangersCache.set(wedstrijdId, await zoek(admin, { wedstrijdId, clubId })) }
      catch (fout) { logHerinneringFout('recipient lookup', fout); ontvangersCache.set(wedstrijdId, null) }
    }
    return ontvangersCache.get(wedstrijdId) ?? null
  }

  const herinnerd = new Set<string>()
  for (const mail of captainMails) {
    if (Date.now() > opties.deadline) { uit.uitgesteld += 1; continue }
    if (!(await claim(admin, mail.sleutel, gelezen.get(sleutelTekst(mail.sleutel)), mail.poging, 'captain', nu))) { uit.niet_geclaimd.captain_4d += 1; continue }
    let initiatorNaam: string | null = null
    if (!mail.captain.heeft_profiel) {
      const o = await ontvangersVan(mail.sleutel.wedstrijd_id, mail.club_id)
      initiatorNaam = o?.rol === 'initiator' ? o.ontvangers[0]?.naam ?? null : null
    }
    const inhoud = captainHerinneringEmail(mail, { homeUrl: opties.homeUrl, initiatorNaam })
    const r = await opties.verstuur({ to: mail.captain.email, ...inhoud })
    if (r.ok) { herinnerd.add(mail.sleutel.groep_id); uit.verstuurd.captain_4d += 1 }
    else { logHerinneringFout('captain mail', { code: r.code }); uit.mislukt.captain_4d += 1 }
    await rond(admin, mail.sleutel, mail.poging, r.ok ? 'verstuurd' : 'mislukt', r.ok ? null : r.code.slice(0, 100), nu)
  }

  for (const samenvatting of samenvattingen) {
    if (Date.now() > opties.deadline) { uit.uitgesteld += 1; continue }
    const o = await ontvangersVan(samenvatting.wedstrijd_id, samenvatting.club_id)
    if (!o) { uit.mislukt.initiator_2d += 1; continue } // lookup failed: nothing claimed, tried again next run
    const rol: OntvangerRol = o.rol

    // Claim one row per listed match; the summary only lists the matches this run won.
    const gewonnen = new Set<string>()
    for (const r of samenvatting.rondes) for (const m of r.matches) {
      if (await claim(admin, m.sleutel, gelezen.get(sleutelTekst(m.sleutel)), m.poging, rol, nu)) gewonnen.add(sleutelTekst(m.sleutel))
    }
    const eigen: InitiatorMail = {
      ...samenvatting,
      rondes: samenvatting.rondes
        .map((r) => ({ ...r, matches: r.matches.filter((m) => gewonnen.has(sleutelTekst(m.sleutel))) }))
        .filter((r) => r.matches.length > 0),
    }
    const regels = eigen.rondes.flatMap((r) => r.matches)
    if (regels.length === 0) { uit.niet_geclaimd.initiator_2d += 1; continue }

    if (o.ontvangers.length === 0) {
      for (const m of regels) await rond(admin, m.sleutel, m.poging, 'overgeslagen', 'geen_ontvanger', nu)
      telOver('geen_ontvanger')
      continue
    }

    const definitief = markeerHerinnerd(eigen, herinnerd)
    let gelukt = 0
    let code = ''
    for (const ontvanger of o.ontvangers) {
      const inhoud = initiatorSamenvattingEmail(definitief, { appUrl: opties.appUrl, naam: ontvanger.naam })
      const r = await opties.verstuur({ to: ontvanger.email, ...inhoud })
      if (r.ok) gelukt += 1
      else { code = r.code; logHerinneringFout('summary mail', { code: r.code }) }
    }
    if (gelukt > 0) uit.verstuurd.initiator_2d += 1
    else uit.mislukt.initiator_2d += 1
    for (const m of regels) await rond(admin, m.sleutel, m.poging, gelukt > 0 ? 'verstuurd' : 'mislukt', gelukt > 0 ? null : code.slice(0, 100) || 'send_failed', nu)
  }
  return uit
}

// ── Dry run ───────────────────────────────────────────────

export interface DryRunMail {
  type: 'captain_4d' | 'initiator_2d'
  competitie: string
  wedstrijd_id: string
  rondes: { ronde_nummer: number; eind_datum: string; dagen_over: number; match_nummers: number[] }[]
  ontvanger_rol: OntvangerRol | null // null: the recipients could not be looked up
  ontvangers: { naam: string | null; adres: string }[] // adres is masked: first letter + *** + domain
  heeft_email: boolean
  heeft_profiel: boolean | null // captain mails only
  al_verstuurd: boolean // a row for this mail already has status verstuurd (always false for a planned mail)
  poging: number // the attempt this would be (1 = first)
  captain_status?: { match_nummer: number; status: string }[] // initiator summaries only
}

export interface DryRunOverslag {
  reden: string
  competitie: string
  wedstrijd_id: string
  type: string | null
  ronde_nummer: number | null
  match_nummer: number | null
  zou_opslaan: boolean
}

export async function dryRunOverzicht(admin: SupabaseClient, invoer: HerinneringInvoer, plan: HerinneringPlan, zoek: typeof mailOntvangers = mailOntvangers) {
  const gelezen = new Map(invoer.herinneringen.map((r) => [sleutelTekst(r), r]))
  const mails: DryRunMail[] = []
  for (const m of plan.mails) {
    if (m.type === 'captain_4d') {
      mails.push({
        type: m.type, competitie: m.competitie, wedstrijd_id: m.sleutel.wedstrijd_id,
        rondes: [{ ronde_nummer: m.ronde.nummer, eind_datum: m.ronde.eind_datum, dagen_over: m.ronde.dagen_over, match_nummers: [m.match_nummer] }],
        ontvanger_rol: 'captain', ontvangers: [{ naam: m.captain.naam, adres: maskeer(m.captain.email) }],
        heeft_email: true, heeft_profiel: m.captain.heeft_profiel,
        al_verstuurd: gelezen.get(sleutelTekst(m.sleutel))?.status === 'verstuurd', poging: m.poging,
      })
      continue
    }
    let o: MailOntvangers | null = null
    try { o = await zoek(admin, { wedstrijdId: m.wedstrijd_id, clubId: m.club_id }) } catch (fout) { logHerinneringFout('recipient lookup', fout) }
    const regels = m.rondes.flatMap((r) => r.matches)
    mails.push({
      type: m.type, competitie: m.competitie, wedstrijd_id: m.wedstrijd_id,
      rondes: m.rondes.map((r) => ({ ronde_nummer: r.nummer, eind_datum: r.eind_datum, dagen_over: r.dagen_over, match_nummers: r.matches.map((x) => x.match_nummer) })),
      ontvanger_rol: o?.rol ?? null,
      ontvangers: (o?.ontvangers ?? []).map((x) => ({ naam: x.naam, adres: maskeer(x.email) })),
      heeft_email: (o?.ontvangers.length ?? 0) > 0, heeft_profiel: null,
      al_verstuurd: regels.some((x) => gelezen.get(sleutelTekst(x.sleutel))?.status === 'verstuurd'),
      poging: Math.max(...regels.map((x) => x.poging)),
      captain_status: m.rondes.flatMap((r) => r.matches.map((x) => ({ match_nummer: x.match_nummer, status: x.captain_status }))),
    })
  }
  const overgeslagen: DryRunOverslag[] = plan.overgeslagen.map((o) => ({
    reden: o.reden, competitie: o.competitie, wedstrijd_id: o.wedstrijd_id, type: o.type ?? null,
    ronde_nummer: o.sleutel?.ronde_nummer ?? null, match_nummer: o.sleutel?.match_nummer ?? null, zou_opslaan: o.opslaan,
  }))
  return { mails, overgeslagen }
}

// ── Test send ─────────────────────────────────────────────

export const MAX_TESTMAILS = 10

// Sends the planned mails with the real templates, but only to the test address and with "[TEST] " in front of
// the subject. Writes nothing. At most MAX_TESTMAILS mails per call.
export async function testVerzending(admin: SupabaseClient, plan: HerinneringPlan, opties: {
  naar: string; verstuur: Verstuurder; homeUrl: string | null; appUrl: string | null; ontvangers?: typeof mailOntvangers
}) {
  const zoek = opties.ontvangers ?? mailOntvangers
  // As if every planned captain reminder went out, so the summary shows "Captain reminded" where it would.
  const captainGroepen = plan.mails.filter((m): m is CaptainMail => m.type === 'captain_4d').map((m) => m.sleutel.groep_id)
  let verstuurd = 0
  let mislukt = 0
  let nietVerstuurd = 0
  for (const m of plan.mails) {
    if (verstuurd + mislukt >= MAX_TESTMAILS) { nietVerstuurd += 1; continue }
    let o: MailOntvangers | null = null
    try { o = await zoek(admin, { wedstrijdId: m.type === 'captain_4d' ? m.sleutel.wedstrijd_id : m.wedstrijd_id, clubId: m.club_id }) }
    catch (fout) { logHerinneringFout('recipient lookup', fout) }
    const inhoud = m.type === 'captain_4d'
      ? captainHerinneringEmail(m, { homeUrl: opties.homeUrl, initiatorNaam: o?.rol === 'initiator' ? o.ontvangers[0]?.naam ?? null : null })
      : initiatorSamenvattingEmail(markeerHerinnerd(m, captainGroepen), { appUrl: opties.appUrl, naam: o?.ontvangers[0]?.naam ?? null })
    const r = await opties.verstuur({ to: opties.naar, subject: `[TEST] ${inhoud.subject}`, html: inhoud.html })
    if (r.ok) verstuurd += 1
    else { mislukt += 1; logHerinneringFout('test mail', { code: r.code }) }
  }
  return { verstuurd, mislukt, niet_verstuurd: nietVerstuurd }
}
