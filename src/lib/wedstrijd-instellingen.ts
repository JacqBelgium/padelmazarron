// Competition settings shared by the new-competition form and the competition page.
import { parseDatum, rondeDatums } from './schema-planning'
import type { CompetitieSoort } from '@/types/database'
import { STANDAARD_COMPETITIE_SOORT, isCompetitieSoort, soortVan } from './competitie-soort'

export const MAX_DEELNEMERS_OPTIES = [4, 8, 12, 16] as const
export const STANDAARD_MAX_DEELNEMERS = 16
export const STANDAARD_RONDE_DUUR = 7
export const RONDE_DUUR_MIN = 1
export const RONDE_DUUR_MAX = 60
export const SPEELDUUR_MIN = 15
export const SPEELDUUR_MAX = 600
// Fallback forfeit games when a stored competition has none (the old column default).
export const STANDAARD_FORFAIT_GAMES = 5
export const FORFAIT_GAMES_MIN = 0
export const FORFAIT_GAMES_MAX = 99
export const TOTAAL_GAMES_MIN = 1
export const TOTAAL_GAMES_MAX = 99
// Group chat invite link: same rule as the check constraint on wedstrijden.groepschat_link.
export const GROEPSCHAT_LINK_MAX = 200
const GROEPSCHAT_LINK_PATROON = /^https:\/\/(chat\.whatsapp\.com|t\.me)\/[A-Za-z0-9_+/?=&%.-]+$/

// Match duration choices and the totals they suggest. The forfeit suggestion is half of the total.
export const SPEELDUUR_KEUZES = [60, 90] as const
export const STANDAARD_SPEELDUUR = 90
const TOTAAL_VOOR_SPEELDUUR: Record<number, number> = { 60: 24, 90: 32 }

export function voorgesteldTotaal(speelduur: string): number | null {
  return TOTAAL_VOOR_SPEELDUUR[Number(speelduur)] ?? null
}
export function voorgesteldForfait(totaal: number) {
  return Math.round(totaal / 2)
}

// Form values are kept as strings so optional fields can be empty.
export type InstellingenWaarden = {
  datumVan: string
  maxDeelnemers: string
  rondeDuurDagen: string
  aantalRondes: string
  speelduurMinuten: string // '' = not set (only possible for an existing competition)
  spelregels: string
  gamesPerWedstrijd: string // total games per match; '' for a legacy competition
  forfaitGames: string
  // Show missed rounds (F) on the public standings and PDF. Editable at any time.
  toonForfaitsPubliek: boolean
  // WhatsApp or Telegram invite link; '' = none. Editable at any time. Never shown on public pages.
  groepschatLink: string
  // Men / Women / Everyone. Only editable while the competition is a draft.
  competitieSoort: CompetitieSoort
  // Not form fields:
  // - opgeslagenSpeelduur: the stored duration, kept as an extra option when it is not 60 or 90.
  // - legacy: existing competition without a total (games_per_wedstrijd null); no total is ever written.
  opgeslagenSpeelduur: string
  legacy: boolean
}

export type InstellingenPayload = {
  datum_van: string
  datum_tot: string
  max_deelnemers: number
  ronde_duur_dagen: number
  aantal_rondes: number | null
  speelduur_minuten: number | null
  spelregels: string | null
  // Left out for a legacy competition, so an existing competition never gets a total.
  games_per_wedstrijd?: number
  forfait_games: number
  toon_forfaits_publiek: boolean
  groepschat_link: string | null
  competitie_soort: CompetitieSoort
}

// New competitions: 90 minutes, total 32, forfeit 16.
export const legeInstellingen: InstellingenWaarden = {
  datumVan: '',
  maxDeelnemers: String(STANDAARD_MAX_DEELNEMERS),
  rondeDuurDagen: String(STANDAARD_RONDE_DUUR),
  aantalRondes: '',
  speelduurMinuten: String(STANDAARD_SPEELDUUR),
  spelregels: '',
  gamesPerWedstrijd: String(TOTAAL_VOOR_SPEELDUUR[STANDAARD_SPEELDUUR]),
  forfaitGames: String(voorgesteldForfait(TOTAAL_VOOR_SPEELDUUR[STANDAARD_SPEELDUUR])),
  toonForfaitsPubliek: false,
  groepschatLink: '',
  competitieSoort: STANDAARD_COMPETITIE_SOORT,
  opgeslagenSpeelduur: '',
  legacy: false,
}

// Applies a change to one field. Each field follows the field above it:
// - a duration of 60 or 90 refills the total (24 or 32) and then the forfeit (half of the total, rounded);
// - a valid total refills the forfeit.
// Both fields stay editable by hand, but the next change above overwrites them.
// A legacy competition has no total: the duration then never touches the forfeit.
export function pasVeldAan<K extends keyof InstellingenWaarden>(w: InstellingenWaarden, veld: K, waarde: InstellingenWaarden[K]): InstellingenWaarden {
  const nieuw = { ...w, [veld]: waarde }
  if (veld === 'speelduurMinuten') {
    const totaal = voorgesteldTotaal(String(waarde))
    if (totaal === null || w.legacy) return nieuw
    nieuw.gamesPerWedstrijd = String(totaal)
    nieuw.forfaitGames = String(voorgesteldForfait(totaal))
  } else if (veld === 'gamesPerWedstrijd' && !w.legacy) {
    const totaal = geheelGetal(String(waarde))
    if (Number.isInteger(totaal) && totaal >= TOTAAL_GAMES_MIN && totaal <= TOTAAL_GAMES_MAX) nieuw.forfaitGames = String(voorgesteldForfait(totaal))
  }
  return nieuw
}

type WedstrijdInstellingenBron = {
  datum_van?: string | null
  max_deelnemers?: number | null
  ronde_duur_dagen?: number | null
  aantal_rondes?: number | null
  speelduur_minuten?: number | null
  spelregels?: string | null
  games_per_wedstrijd?: number | null
  forfait_games?: number | null
  toon_forfaits_publiek?: boolean | null
  groepschat_link?: string | null
  competitie_soort?: string | null
}

export function waardenUitWedstrijd(w: WedstrijdInstellingenBron): InstellingenWaarden {
  const speelduur = w.speelduur_minuten ? String(w.speelduur_minuten) : ''
  const totaal = w.games_per_wedstrijd ?? null
  const forfait = w.forfait_games ?? STANDAARD_FORFAIT_GAMES
  return {
    datumVan: w.datum_van ? w.datum_van.slice(0, 10) : '',
    maxDeelnemers: String(w.max_deelnemers ?? STANDAARD_MAX_DEELNEMERS),
    rondeDuurDagen: String(w.ronde_duur_dagen ?? STANDAARD_RONDE_DUUR),
    aantalRondes: w.aantal_rondes ? String(w.aantal_rondes) : '',
    speelduurMinuten: speelduur,
    spelregels: w.spelregels ?? '',
    gamesPerWedstrijd: totaal === null ? '' : String(totaal),
    forfaitGames: String(forfait),
    toonForfaitsPubliek: w.toon_forfaits_publiek === true,
    groepschatLink: w.groepschat_link ?? '',
    competitieSoort: soortVan(w),
    opgeslagenSpeelduur: speelduur,
    legacy: totaal === null,
  }
}

// 'Match: 90 min, 32 games, forfait 16' (value part), or only the duration for a legacy competition.
export function wedstrijdSamenvatting(w: { speelduur_minuten?: number | null; games_per_wedstrijd?: number | null; forfait_games?: number | null }) {
  const duur = w.speelduur_minuten ? `${w.speelduur_minuten} min` : 'Not set'
  if (w.games_per_wedstrijd == null) return duur
  return `${duur}, ${w.games_per_wedstrijd} games, forfait ${w.forfait_games ?? STANDAARD_FORFAIT_GAMES}`
}

const geheelGetal = (waarde: string) => (/^\d+$/.test(waarde.trim()) ? Number(waarde.trim()) : NaN)

// Forfeit games: whole number from 0 to 99. It stays editable after the start (default for new forfeits only).
export function leesForfaitGames(waarde: string): { forfait_games: number } | { fout: string } {
  const games = geheelGetal(waarde)
  if (!Number.isInteger(games) || games < FORFAIT_GAMES_MIN || games > FORFAIT_GAMES_MAX)
    return { fout: `Forfait games must be a whole number from ${FORFAIT_GAMES_MIN} to ${FORFAIT_GAMES_MAX}.` }
  return { forfait_games: games }
}

// Group chat link: trimmed, empty becomes null. Shared by naarPayload and the save after the start.
export function leesGroepschatLink(waarde: string): { groepschat_link: string | null } | { fout: string } {
  const link = waarde.trim()
  if (!link) return { groepschat_link: null }
  if (link.length > GROEPSCHAT_LINK_MAX) return { fout: `Group chat link can be at most ${GROEPSCHAT_LINK_MAX} characters.` }
  if (!GROEPSCHAT_LINK_PATROON.test(link))
    return { fout: 'Group chat link must be a WhatsApp or Telegram invite link that starts with https://chat.whatsapp.com/ or https://t.me/.' }
  return { groepschat_link: link }
}

// Number of rounds actually played: the entered value, or participants minus one when empty.
export function effectieveRondes(waarden: InstellingenWaarden): number | null {
  const max = geheelGetal(waarden.maxDeelnemers)
  if (!Number.isInteger(max) || max < 4) return null
  if (!waarden.aantalRondes.trim()) return max - 1
  const rondes = geheelGetal(waarden.aantalRondes)
  return Number.isInteger(rondes) && rondes >= 1 && rondes <= max - 1 ? rondes : null
}

// Real number of rounds of a competition: the existing rounds when it has any, otherwise
// aantal_rondes when set, otherwise max_deelnemers - 1.
export function aantalRondesVan(w: { aantal_rondes?: number | null; max_deelnemers?: number | null }, bestaandeRondes = 0) {
  if (bestaandeRondes > 0) return bestaandeRondes
  return w.aantal_rondes ?? Math.max(0, (w.max_deelnemers ?? 0) - 1)
}

// End date = start date + rounds * round length - 1 day, or null when the values are not valid yet.
export function berekenEinddatum(waarden: InstellingenWaarden): string | null {
  const start = parseDatum(waarden.datumVan)
  const rondes = effectieveRondes(waarden)
  const duur = geheelGetal(waarden.rondeDuurDagen)
  if (start === null || rondes === null || !Number.isInteger(duur) || duur < RONDE_DUUR_MIN || duur > RONDE_DUUR_MAX) return null
  return rondeDatums(start, duur, rondes)[rondes - 1].eind_datum
}

// Validates the form and returns the columns to write, or a message for the first problem found.
export function naarPayload(waarden: InstellingenWaarden): { payload: InstellingenPayload } | { fout: string } {
  if (parseDatum(waarden.datumVan) === null) return { fout: 'Enter a valid start date.' }

  const max = geheelGetal(waarden.maxDeelnemers)
  if (!(MAX_DEELNEMERS_OPTIES as readonly number[]).includes(max)) return { fout: 'Maximum participants must be 4, 8, 12 or 16.' }

  const duur = geheelGetal(waarden.rondeDuurDagen)
  if (!Number.isInteger(duur) || duur < RONDE_DUUR_MIN || duur > RONDE_DUUR_MAX)
    return { fout: `Round length must be between ${RONDE_DUUR_MIN} and ${RONDE_DUUR_MAX} days.` }

  let aantalRondes: number | null = null
  if (waarden.aantalRondes.trim()) {
    aantalRondes = geheelGetal(waarden.aantalRondes)
    if (!Number.isInteger(aantalRondes) || aantalRondes < 1 || aantalRondes > max - 1)
      return { fout: `Number of rounds must be between 1 and ${max - 1}.` }
  }

  // Required: 60 or 90, or a stored other value that is kept.
  if (!waarden.speelduurMinuten.trim()) return { fout: 'Choose a match duration.' }
  const speelduur = geheelGetal(waarden.speelduurMinuten)
  if (!Number.isInteger(speelduur) || speelduur < SPEELDUUR_MIN || speelduur > SPEELDUUR_MAX)
    return { fout: `Match duration must be between ${SPEELDUUR_MIN} and ${SPEELDUUR_MAX} minutes.` }

  // Total games per match: 1 to 99. A legacy competition has none and never gets one.
  let totaal: number | null = null
  if (!waarden.legacy) {
    totaal = geheelGetal(waarden.gamesPerWedstrijd)
    if (!Number.isInteger(totaal) || totaal < TOTAAL_GAMES_MIN || totaal > TOTAAL_GAMES_MAX)
      return { fout: `Total games per match must be a whole number from ${TOTAAL_GAMES_MIN} to ${TOTAAL_GAMES_MAX}.` }
  }

  const forfait = leesForfaitGames(waarden.forfaitGames)
  if ('fout' in forfait) return forfait
  if (totaal !== null && forfait.forfait_games > totaal)
    return { fout: `Forfait games cannot be more than the total games per match (${totaal}).` }

  if (!isCompetitieSoort(waarden.competitieSoort)) return { fout: 'Choose who can take part: Men, Women or Everyone.' }

  const groepschat = leesGroepschatLink(waarden.groepschatLink)
  if ('fout' in groepschat) return groepschat

  const einddatum = berekenEinddatum(waarden)
  if (!einddatum) return { fout: 'Could not compute the end date.' }

  return {
    payload: {
      datum_van: waarden.datumVan,
      datum_tot: einddatum,
      max_deelnemers: max,
      ronde_duur_dagen: duur,
      aantal_rondes: aantalRondes,
      speelduur_minuten: speelduur,
      spelregels: waarden.spelregels.trim() || null,
      ...(totaal !== null ? { games_per_wedstrijd: totaal } : {}),
      forfait_games: forfait.forfait_games,
      toon_forfaits_publiek: waarden.toonForfaitsPubliek,
      groepschat_link: groepschat.groepschat_link,
      competitie_soort: waarden.competitieSoort,
    },
  }
}
