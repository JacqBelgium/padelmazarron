// Court problems and captain changes for the admin pages: labels, response types and the browser calls to the
// admin routes. Safe for the browser: no service-role client here (that is lib/problemen.ts, server only).
// Only the beheer pages use this; the public schedule, standings and PDF routes never show problems.

export const PROBLEEM_REDENEN = ['baan_niet_gevonden', 'geen_captain_meer', 'spelers_reageren_niet'] as const
export type ProbleemReden = (typeof PROBLEEM_REDENEN)[number]

// A copy of lib/baan-problemen.ts in the home app; change them in both places.
export const PROBLEEM_LABELS: Record<ProbleemReden, string> = {
  baan_niet_gevonden: 'Court not found',
  geen_captain_meer: 'I can no longer be captain',
  spelers_reageren_niet: 'Players do not respond',
}

export function probleemLabel(reden: string): string {
  return (PROBLEEM_LABELS as Record<string, string>)[reden] ?? 'Other'
}

// GET /api/wedstrijden/[id]/problemen: one open problem. No email addresses or phone numbers.
export interface OpenProbleem {
  id: string
  groep_id: string
  ronde_id: string
  ronde_nummer: number
  match_nummer: number
  reden: ProbleemReden
  opmerking: string | null
  gemeld_op: string
  aantal_meldingen: number
  gemeld_door_naam: string | null
}

// GET /api/wedstrijden/[id]/captain/[groepId]: a player who may become captain.
export interface CaptainKandidaat {
  speler_id: string
  naam: string
  is_current_captain: boolean
  heeft_profiel: boolean
  is_invaller: boolean
}

export interface CaptainKeuze {
  kandidaten: CaptainKandidaat[]
  heeft_captain: boolean
  captain_afwezig: boolean
  captain_heeft_invaller: boolean
}

export const algemeneFout = 'Something went wrong. Please try again.'

// The English message of an error response ({ fout }), or a general one.
export async function leesFout(response: Response): Promise<string> {
  try {
    const data = await response.json()
    if (typeof data?.fout === 'string' && data.fout) return data.fout as string
  } catch { /* no JSON body */ }
  return algemeneFout
}

// '1 problem reported' / '3 problems reported'.
export function problemenTekst(aantal: number): string {
  return `${aantal} ${aantal === 1 ? 'problem' : 'problems'} reported`
}

// '21 Dec 2026', in the browser's own time zone.
export function meldDatum(tijdstip: string): string {
  const datum = new Date(tijdstip)
  return Number.isNaN(datum.getTime()) ? '' : datum.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// The open problems of one competition, or null when they could not be loaded.
export async function laadOpenProblemen(wedstrijdId: string): Promise<OpenProbleem[] | null> {
  try {
    const response = await fetch(`/api/wedstrijden/${encodeURIComponent(wedstrijdId)}/problemen`, { cache: 'no-store' })
    if (!response.ok) return null
    const data = await response.json()
    return Array.isArray(data?.problemen) ? (data.problemen as OpenProbleem[]) : null
  } catch {
    return null
  }
}

// { [wedstrijd_id]: number of open problems } for the user's own organization; {} when it could not be loaded.
export async function laadProbleemAantallen(): Promise<Record<string, number>> {
  try {
    const response = await fetch('/api/problemen', { cache: 'no-store' })
    if (!response.ok) return {}
    const data: unknown = await response.json()
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    const aantallen: Record<string, number> = {}
    for (const [id, aantal] of Object.entries(data as Record<string, unknown>)) {
      if (typeof aantal === 'number' && aantal > 0) aantallen[id] = aantal
    }
    return aantallen
  } catch {
    return {}
  }
}

// The captain choice of one match, or null when it could not be loaded.
export async function laadCaptainKeuze(wedstrijdId: string, groepId: string): Promise<CaptainKeuze | null> {
  try {
    const response = await fetch(`/api/wedstrijden/${encodeURIComponent(wedstrijdId)}/captain/${encodeURIComponent(groepId)}`, { cache: 'no-store' })
    if (!response.ok) return null
    const data = await response.json()
    return Array.isArray(data?.kandidaten) ? (data as CaptainKeuze) : null
  } catch {
    return null
  }
}
