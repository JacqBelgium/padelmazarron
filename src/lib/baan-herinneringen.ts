// Court reservation reminders: which mails are due on a given day. PURE: no database, no mail, no clock (today
// and now come in as arguments), so the same input always gives the same plan. The cron route loads the data,
// claims baan_herinneringen rows, sends and saves; this file only decides.
//
// Rules:
// - dagen_over = eind_datum - today (Europe/Brussels), in whole days. Captain reminder when 0 <= dagen_over <= 4,
//   Initiator summary when 0 <= dagen_over <= 2, nothing when dagen_over < 0. "<= N and not yet handled" also
//   catches up after a missed day.
// - A captain whose participation in the competition is no longer 'bevestigd' (for example a player who stopped)
//   gets no captain reminder; the Initiator summary still lists the match. Listed only, never saved, so a new
//   captain is still reminded.
// - Only competitions with status Actief, rounds Open or Gepland, matches without a result and without a
//   reservation with status 'gereserveerd'. Clubs with is_demo and test or demo competitions are skipped
//   (listed, never saved).
// - baan_herinneringen is keyed on (wedstrijd_id, ronde_nummer, match_nummer, type), so a regenerated schedule
//   does not remind the same match again. verstuurd and overgeslagen are final; mislukt is retried while
//   pogingen < 3; a 'bezig' row older than 30 minutes is claimable again.
import { isTestCompetitie } from '@/lib/labels'
import { adres, emailPatroon, volledigeNaam } from '@/lib/mail-ontvangers'

export const CAPTAIN_DAGEN = 4
export const INITIATOR_DAGEN = 2
export const MAX_POGINGEN = 3
export const BEZIG_VERLOOPT_MS = 30 * 60 * 1000

export type HerinneringType = 'captain_4d' | 'initiator_2d'
export type HerinneringStatus = 'bezig' | 'verstuurd' | 'mislukt' | 'overgeslagen'
export type OntvangerRol = 'captain' | 'initiator' | 'beheerder'

// ── Input ─────────────────────────────────────────────────

export interface ClubInvoer { id: string; is_demo: boolean | null }
export interface WedstrijdInvoer { id: string; naam: string | null; status: string; club_id: string }
export interface RondeInvoer {
  id: string; wedstrijd_id: string; ronde_nummer: number; status: string
  start_datum: string | null; eind_datum: string | null
}
// email and profiel_id are only used to decide; a planned captain mail carries the address to the sender.
export interface SpelerInvoer {
  id: string; voornaam: string | null; achternaam: string | null; email: string | null; profiel_id: string | null
}
export interface MatchInvoer {
  id: string // groepen.id
  ronde_id: string
  baan_nummer: number // the match number in its round
  status: string | null // groepen.status: empty or 'gepland' means no outcome yet
  captain_speler_id: string | null
  heeft_games: boolean // any set row of this match with games
  teams: { team1: [string, string]; team2: [string, string] } | null
  // Substitutes: speler_id plays in place of vervangt_speler_id.
  invallers: { speler_id: string; vervangt_speler_id: string | null }[]
}
export interface ReserveringInvoer { groep_id: string; status: string }
// deelnames of the captains: a captain with a row whose status is not 'bevestigd' gets no captain reminder.
export interface DeelnameInvoer { wedstrijd_id: string; speler_id: string; uitnodiging_status: string | null }
export interface HerinneringRij {
  wedstrijd_id: string; ronde_nummer: number; match_nummer: number; type: HerinneringType
  status: HerinneringStatus; pogingen: number; geclaimd_op: string
}

export interface HerinneringInvoer {
  vandaag: string // YYYY-MM-DD in Europe/Brussels (vandaagBrussel())
  nu: string // ISO timestamp, for the age of 'bezig' rows
  clubs: ClubInvoer[]
  wedstrijden: WedstrijdInvoer[]
  rondes: RondeInvoer[]
  matches: MatchInvoer[]
  spelers: SpelerInvoer[]
  reserveringen: ReserveringInvoer[]
  herinneringen: HerinneringRij[]
  // Optional: without it every captain counts as a participant (as before).
  deelnames?: DeelnameInvoer[]
  // Dry run only: also plan for demo clubs and test or demo competitions. Never set on a real run.
  ook_test?: boolean
}

// ── Output ────────────────────────────────────────────────

// The unique key of a baan_herinneringen row plus the ids the route saves with it.
export interface HerinneringSleutel {
  wedstrijd_id: string; ronde_id: string; groep_id: string; ronde_nummer: number; match_nummer: number; type: HerinneringType
}

export interface RondeGegevens { id: string; nummer: number; start_datum: string | null; eind_datum: string; dagen_over: number }

export interface CaptainMail {
  type: 'captain_4d'
  sleutel: HerinneringSleutel
  poging: number // the value for baan_herinneringen.pogingen when this claim succeeds
  club_id: string
  competitie: string
  ronde: RondeGegevens
  match_nummer: number
  teams: { team1: string[]; team2: string[] }
  // email: the only address in the plan; never shown in a mail or logged.
  captain: { speler_id: string; voornaam: string | null; naam: string; email: string; heeft_profiel: boolean }
}

// herinnerd: a captain reminder was really sent earlier. herinnering_gepland: one is planned in this same run;
// the route turns it into herinnerd only after that mail went out (markeerHerinnerd).
export type CaptainStatusInSamenvatting = 'herinnerd' | 'herinnering_gepland' | 'niet_herinnerd' | 'geen_email' | 'geen_captain'

export interface SamenvattingMatch {
  sleutel: HerinneringSleutel
  poging: number
  match_nummer: number
  captain_naam: string | null
  captain_heeft_profiel: boolean
  captain_status: CaptainStatusInSamenvatting
}

export interface InitiatorMail {
  type: 'initiator_2d'
  wedstrijd_id: string
  club_id: string
  competitie: string
  // Grouped by round, rounds and matches in order.
  rondes: (RondeGegevens & { matches: SamenvattingMatch[] })[]
}

export type GeplandeMail = CaptainMail | InitiatorMail

export type OverslagReden =
  | 'demo' | 'test' // whole competition; listed only, never saved
  | 'geen_email' | 'geen_captain' // captain reminder; saved as status 'overgeslagen'
  | 'captain_niet_deelnemer' // captain reminder; the captain's participation is not 'bevestigd'; listed only
  | 'al_verstuurd' | 'al_overgeslagen' | 'bezig' | 'max_pogingen' // already handled; listed only

export interface Overslag {
  reden: OverslagReden
  // true: the route saves a baan_herinneringen row with status 'overgeslagen' and this reason.
  opslaan: boolean
  wedstrijd_id: string
  competitie: string
  type?: HerinneringType
  sleutel?: HerinneringSleutel
  poging?: number
}

export interface HerinneringPlan { mails: GeplandeMail[]; overgeslagen: Overslag[] }

// ── Helpers ───────────────────────────────────────────────

const DAG_MS = 24 * 60 * 60 * 1000

function datumMs(datum: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(datum)
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

// Whole days from vandaag to eind (both YYYY-MM-DD); null when a date is missing or invalid.
export function dagenOver(vandaag: string, eind: string | null | undefined): number | null {
  if (!eind) return null
  const a = datumMs(vandaag)
  const b = datumMs(eind)
  return a === null || b === null ? null : Math.round((b - a) / DAG_MS)
}

export function heeftUitslag(match: Pick<MatchInvoer, 'status' | 'heeft_games'>) {
  return match.heeft_games || (!!match.status && match.status !== 'gepland')
}

export type ClaimUitkomst =
  | { claimbaar: true; poging: number }
  | { claimbaar: false; reden: 'al_verstuurd' | 'al_overgeslagen' | 'bezig' | 'max_pogingen' }

// Whether a reminder may be (re)claimed, given its existing row (or none).
export function claimUitkomst(rij: HerinneringRij | undefined, nu: string): ClaimUitkomst {
  if (!rij) return { claimbaar: true, poging: 1 }
  switch (rij.status) {
    case 'verstuurd': return { claimbaar: false, reden: 'al_verstuurd' }
    case 'overgeslagen': return { claimbaar: false, reden: 'al_overgeslagen' }
    case 'mislukt':
      return rij.pogingen < MAX_POGINGEN ? { claimbaar: true, poging: rij.pogingen + 1 } : { claimbaar: false, reden: 'max_pogingen' }
    case 'bezig': {
      const leeftijd = Date.parse(nu) - Date.parse(rij.geclaimd_op)
      // An unreadable timestamp counts as old, so a row can never stay stuck.
      return !Number.isFinite(leeftijd) || leeftijd > BEZIG_VERLOOPT_MS
        ? { claimbaar: true, poging: rij.pogingen + 1 }
        : { claimbaar: false, reden: 'bezig' }
    }
    default: return { claimbaar: false, reden: 'al_overgeslagen' }
  }
}

function sleutelTekst(wedstrijdId: string, rondeNummer: number, matchNummer: number, type: HerinneringType) {
  return `${wedstrijdId}|${rondeNummer}|${matchNummer}|${type}`
}

// ── The plan ──────────────────────────────────────────────

export function planHerinneringen(invoer: HerinneringInvoer): HerinneringPlan {
  const clubs = new Map(invoer.clubs.map((c) => [c.id, c]))
  const spelers = new Map(invoer.spelers.map((s) => [s.id, s]))
  const deelnameStatus = new Map((invoer.deelnames ?? []).map((d) => [`${d.wedstrijd_id}|${d.speler_id}`, d.uitnodiging_status]))
  const gereserveerd = new Set(invoer.reserveringen.filter((r) => r.status === 'gereserveerd').map((r) => r.groep_id))
  const rijen = new Map(invoer.herinneringen.map((r) => [sleutelTekst(r.wedstrijd_id, r.ronde_nummer, r.match_nummer, r.type), r]))
  const matchesPerRonde = new Map<string, MatchInvoer[]>()
  for (const m of invoer.matches) matchesPerRonde.set(m.ronde_id, [...(matchesPerRonde.get(m.ronde_id) ?? []), m])

  const mails: GeplandeMail[] = []
  const overgeslagen: Overslag[] = []

  const wedstrijden = invoer.wedstrijden
    .filter((w) => w.status === 'Actief')
    .sort((a, b) => (a.naam ?? '').localeCompare(b.naam ?? '') || a.id.localeCompare(b.id))

  for (const w of wedstrijden) {
    const competitie = w.naam?.trim() || 'Competition'
    if (!invoer.ook_test && clubs.get(w.club_id)?.is_demo === true) { overgeslagen.push({ reden: 'demo', opslaan: false, wedstrijd_id: w.id, competitie }); continue }
    if (!invoer.ook_test && isTestCompetitie(w.naam)) {
      overgeslagen.push({ reden: /^demo/i.test(competitie) ? 'demo' : 'test', opslaan: false, wedstrijd_id: w.id, competitie })
      continue
    }

    const samenvatting: InitiatorMail = { type: 'initiator_2d', wedstrijd_id: w.id, club_id: w.club_id, competitie, rondes: [] }
    const rondes = invoer.rondes
      .filter((r) => r.wedstrijd_id === w.id && (r.status === 'Open' || r.status === 'Gepland'))
      .sort((a, b) => a.ronde_nummer - b.ronde_nummer)

    for (const r of rondes) {
      const over = dagenOver(invoer.vandaag, r.eind_datum)
      if (over === null || over < 0 || over > CAPTAIN_DAGEN) continue
      const ronde: RondeGegevens = { id: r.id, nummer: r.ronde_nummer, start_datum: r.start_datum, eind_datum: r.eind_datum as string, dagen_over: over }
      const rondeMatches: SamenvattingMatch[] = []

      const open = (matchesPerRonde.get(r.id) ?? [])
        .filter((m) => !heeftUitslag(m) && !gereserveerd.has(m.id))
        .sort((a, b) => a.baan_nummer - b.baan_nummer)

      for (const m of open) {
        const sleutel = (type: HerinneringType): HerinneringSleutel => ({
          wedstrijd_id: w.id, ronde_id: r.id, groep_id: m.id, ronde_nummer: r.ronde_nummer, match_nummer: m.baan_nummer, type,
        })
        const captain = m.captain_speler_id ? spelers.get(m.captain_speler_id) ?? null : null
        const captainNaam = captain ? volledigeNaam(captain.voornaam, captain.achternaam) ?? 'Unknown player' : null
        const email = adres(captain?.email)
        const heeftProfiel = !!captain?.profiel_id
        const captainOntbreekt: 'geen_captain' | 'geen_email' | null = !captain ? 'geen_captain' : !emailPatroon.test(email) ? 'geen_email' : null

        // Captain reminder.
        const captainRij = rijen.get(sleutelTekst(w.id, r.ronde_nummer, m.baan_nummer, 'captain_4d'))
        const captainClaim = claimUitkomst(captainRij, invoer.nu)
        const captainDeelname = captain ? deelnameStatus.get(`${w.id}|${captain.id}`) : undefined
        const captainGestopt = captainDeelname !== undefined && captainDeelname !== 'bevestigd'
        let captainStatus: CaptainStatusInSamenvatting
        if (captainGestopt) {
          // Not saved: the Initiator may still change the captain, and the new captain is then reminded.
          captainStatus = 'niet_herinnerd'
          overgeslagen.push({ reden: 'captain_niet_deelnemer', opslaan: false, wedstrijd_id: w.id, competitie, type: 'captain_4d', sleutel: sleutel('captain_4d') })
        } else if (captainOntbreekt) {
          captainStatus = captainOntbreekt
          overgeslagen.push(captainClaim.claimbaar
            ? { reden: captainOntbreekt, opslaan: true, wedstrijd_id: w.id, competitie, type: 'captain_4d', sleutel: sleutel('captain_4d'), poging: captainClaim.poging }
            : { reden: captainClaim.reden, opslaan: false, wedstrijd_id: w.id, competitie, type: 'captain_4d', sleutel: sleutel('captain_4d') })
        } else if (captainClaim.claimbaar) {
          captainStatus = 'herinnering_gepland'
          mails.push({
            type: 'captain_4d', sleutel: sleutel('captain_4d'), poging: captainClaim.poging, club_id: w.club_id, competitie, ronde,
            match_nummer: m.baan_nummer, teams: teamNamen(m, spelers),
            captain: { speler_id: captain!.id, voornaam: captain!.voornaam?.trim() || null, naam: captainNaam!, email, heeft_profiel: heeftProfiel },
          })
        } else {
          captainStatus = captainRij?.status === 'verstuurd' ? 'herinnerd' : 'niet_herinnerd'
          overgeslagen.push({ reden: captainClaim.reden, opslaan: false, wedstrijd_id: w.id, competitie, type: 'captain_4d', sleutel: sleutel('captain_4d') })
        }

        // Initiator summary line.
        if (over <= INITIATOR_DAGEN) {
          const claim = claimUitkomst(rijen.get(sleutelTekst(w.id, r.ronde_nummer, m.baan_nummer, 'initiator_2d')), invoer.nu)
          if (claim.claimbaar) {
            rondeMatches.push({
              sleutel: sleutel('initiator_2d'), poging: claim.poging, match_nummer: m.baan_nummer,
              captain_naam: captainNaam, captain_heeft_profiel: heeftProfiel, captain_status: captainStatus,
            })
          } else {
            overgeslagen.push({ reden: claim.reden, opslaan: false, wedstrijd_id: w.id, competitie, type: 'initiator_2d', sleutel: sleutel('initiator_2d') })
          }
        }
      }
      if (rondeMatches.length > 0) samenvatting.rondes.push({ ...ronde, matches: rondeMatches })
    }
    if (samenvatting.rondes.length > 0) mails.push(samenvatting)
  }
  return { mails, overgeslagen }
}

// The two teams as names; a player with a substitute is shown as that substitute.
function teamNamen(m: MatchInvoer, spelers: Map<string, SpelerInvoer>): { team1: string[]; team2: string[] } {
  if (!m.teams) return { team1: [], team2: [] }
  const naam = (id: string) => {
    const vervanger = m.invallers.find((i) => i.vervangt_speler_id === id)?.speler_id
    const s = spelers.get(vervanger ?? id)
    return (s && volledigeNaam(s.voornaam, s.achternaam)) || 'Unknown player'
  }
  return { team1: m.teams.team1.map(naam), team2: m.teams.team2.map(naam) }
}

// After the captain mails of this run: herinnering_gepland becomes herinnerd for the matches whose mail really
// went out (groep ids), and niet_herinnerd for the others. Returns a new summary; the input is not changed.
export function markeerHerinnerd(mail: InitiatorMail, verstuurdeGroepIds: Iterable<string>): InitiatorMail {
  const verstuurd = new Set(verstuurdeGroepIds)
  return {
    ...mail,
    rondes: mail.rondes.map((r) => ({
      ...r,
      matches: r.matches.map((m) => m.captain_status !== 'herinnering_gepland'
        ? m
        : { ...m, captain_status: verstuurd.has(m.sleutel.groep_id) ? 'herinnerd' : 'niet_herinnerd' }),
    })),
  }
}
