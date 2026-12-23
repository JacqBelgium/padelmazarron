// Mail templates for the court reservation reminders: subject and HTML only, nothing is sent here.
// Names only: never an e-mail address or phone number of a player.
import { escapeHtml } from '@/lib/html'
import type { CaptainMail, InitiatorMail, SamenvattingMatch } from '@/lib/baan-herinneringen'

// The sender of the other comp mails, with the address the daily mail uses when the variable is not set.
export function afzender() {
  return process.env.RESEND_FROM_EMAIL?.trim() || 'noreply@pickmynumbers.eu'
}

// A base URL from an environment variable (HOME_APP_URL, NEXT_PUBLIC_APP_URL), without trailing slashes;
// null when it is missing or not http(s), so a mail never gets a broken link.
export function basisUrl(waarde: string | undefined | null): string | null {
  const url = (waarde ?? '').trim().replace(/\/+$/, '')
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : null
}

const DAGEN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MAANDEN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 'yyyy-mm-dd' -> 'Thu 31 Dec 2026'. A calendar date, so no time zone is involved.
export function datumLang(datum: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(datum ?? '')
  if (!m) return ''
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return `${DAGEN[d.getUTCDay()]} ${d.getUTCDate()} ${MAANDEN[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

function periode(start: string | null, eind: string) {
  return start ? `${datumLang(start)} - ${datumLang(eind)}` : `until ${datumLang(eind)}`
}

const groet = '<p>Kind regards,<br />The RacketComp team</p>'

// ── Captain ───────────────────────────────────────────────

// homeUrl: HOME_APP_URL (basisUrl). initiatorNaam: only used when the captain has no profile.
export function captainHerinneringEmail(mail: CaptainMail, { homeUrl, initiatorNaam }: { homeUrl: string | null; initiatorNaam: string | null }) {
  const { competitie, ronde, match_nummer: nummer, teams, captain } = mail
  const delen = [
    `<p>Hi${captain.voornaam ? ` ${escapeHtml(captain.voornaam)}` : ''},</p>`,
    `<p>You are the captain of match ${escapeHtml(nummer)} in <strong>${escapeHtml(competitie)}</strong>, round ${escapeHtml(ronde.nummer)} (${escapeHtml(periode(ronde.start_datum, ronde.eind_datum))}).</p>`,
    `<p>There is <strong>no court reservation yet</strong> for your match. The round ends on ${escapeHtml(datumLang(ronde.eind_datum))}.</p>`,
  ]
  if (teams.team1.length > 0) {
    delen.push(`<p>Teams: ${escapeHtml(teams.team1.join(' & '))} vs ${escapeHtml(teams.team2.join(' & '))}</p>`)
  }
  if (captain.heeft_profiel) {
    const mijnMatches = homeUrl
      ? `<a href="${escapeHtml(`${homeUrl}/profiel`)}">My matches</a>`
      : 'My matches on your RacketComp profile'
    delen.push(`<p>Please book a court and add the reservation under <strong>${mijnMatches}</strong>. Your fellow players then get an e-mail automatically.</p>`)
    delen.push('<p>Can\'t be captain? Use "Report a problem" in My matches.</p>')
  } else {
    delen.push(`<p>You don't have a RacketComp account, so you can't enter the reservation in the app. Please book a court and tell the Initiator${initiatorNaam ? `, ${escapeHtml(initiatorNaam)}` : ''}.</p>`)
  }
  delen.push(groet)
  return { subject: `Court reservation needed: ${competitie}, round ${ronde.nummer}`, html: delen.join('') }
}

// ── Initiator summary ─────────────────────────────────────

function samenvattingRegel(m: SamenvattingMatch) {
  const delen = [`Match ${escapeHtml(m.match_nummer)}`]
  if (m.captain_status === 'geen_captain' || !m.captain_naam) {
    delen.push('No captain')
  } else {
    delen.push(`Captain: ${escapeHtml(m.captain_naam)}${m.captain_heeft_profiel ? '' : ' (no RacketComp profile: cannot enter it in the app)'}`)
    if (m.captain_status === 'geen_email') delen.push('Captain could not be e-mailed')
    if (m.captain_status === 'herinnerd') delen.push('Captain reminded')
  }
  return `&bull; ${delen.join(' &middot; ')}`
}

// appUrl: NEXT_PUBLIC_APP_URL of the comp app (basisUrl). naam: the recipient's name, or null.
// "Captain reminded" only appears for matches whose captain reminder was really sent: run markeerHerinnerd
// with the captain mails of this run before calling this.
export function initiatorSamenvattingEmail(mail: InitiatorMail, { appUrl, naam }: { appUrl: string | null; naam: string | null }) {
  const aantal = mail.rondes.reduce((som, r) => som + r.matches.length, 0)
  const delen = [
    `<p>Hi${naam ? ` ${escapeHtml(naam)}` : ''},</p>`,
    `<p>${aantal === 1 ? 'This match' : 'These matches'} in <strong>${escapeHtml(mail.competitie)}</strong> still ${aantal === 1 ? 'has' : 'have'} no court reservation:</p>`,
  ]
  for (const r of mail.rondes) {
    const link = appUrl
      ? ` &ndash; <a href="${escapeHtml(`${appUrl}/beheer/wedstrijden/${encodeURIComponent(mail.wedstrijd_id)}/rondes/${encodeURIComponent(r.id)}`)}">Open round ${escapeHtml(r.nummer)}</a>`
      : ''
    delen.push(`<p><strong>Round ${escapeHtml(r.nummer)}</strong> (ends ${escapeHtml(datumLang(r.eind_datum))})${link}<br />${r.matches.map(samenvattingRegel).join('<br />')}</p>`)
  }
  if (mail.rondes.some((r) => r.matches.some((m) => m.captain_status === 'herinnerd'))) {
    delen.push('<p>The captains of the matches marked "Captain reminded" got a reminder e-mail.</p>')
  }
  delen.push(groet)
  const onderwerp = `${aantal} ${aantal === 1 ? 'match' : 'matches'} without a court reservation: ${mail.competitie}`
  return { subject: onderwerp, html: delen.join('') }
}
