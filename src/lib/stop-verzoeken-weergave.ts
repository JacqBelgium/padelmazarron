// Players who asked to leave an Actief competition (stop_verzoeken), for the admin pages only: the types, the texts
// and the browser calls. Safe for the browser (the server side is lib/stop-verzoeken.ts). Never on public pages.

// One remaining match of a player: in a round that is Open, Volledig or Gepland, without a result, where the player
// is planned (not a substitute), not marked absent and has no substitute.
export type RestMatch = {
  groep_id: string
  ronde_id: string
  ronde_nummer: number
  ronde_status: string
  baan_nummer: number
  captain: boolean
}

// status 'open': asked to leave, not answered yet. 'afgehandeld': the Initiator confirmed the player stopped; listed
// only while matches remain. reden: only from the competition route, for the competition page.
export type StopSpeler = {
  // The request shown: the open one, or the newest handled one. Used by the confirm and decline buttons.
  verzoek_id: string
  speler_id: string
  naam: string
  status: 'open' | 'afgehandeld'
  aangevraagd_op: string | null
  reden?: string | null
  resterend: RestMatch[]
}

// Per competition, for the Action needed lines: open requests by name, and handled players with matches in an
// open round (Open or Volledig) that still need a substitute or an absent result.
export type StopActie = { naam: string; open: string[]; gestopt: { naam: string; aantal: number }[] }

export const OPEN_RONDES = ['Open', 'Volledig']

export function stopOpenTekst(speler: string, competitie: string) {
  return `${speler} asked to leave ${competitie}`
}

export function stopGestoptTekst(speler: string, aantal: number) {
  return `${speler}: ${aantal} ${aantal === 1 ? 'match still needs' : 'matches still need'} a substitute or absent result`
}

// 'Mon 28 Dec 2026' in Brussels time.
export function datumKort(waarde: string | null | undefined) {
  if (!waarde) return ''
  const d = new Date(waarde)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' })
}

async function leesJson(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) return null
  return response.json()
}

// The players of one competition who asked to leave or stopped. With rondeId: only their matches in that round,
// and without the reason. On any error: an empty list.
export async function laadStopSpelers(wedstrijdId: string, rondeId?: string): Promise<StopSpeler[]> {
  try {
    const url = `/api/wedstrijden/${encodeURIComponent(wedstrijdId)}/stop-verzoeken${rondeId ? `?ronde_id=${encodeURIComponent(rondeId)}` : ''}`
    const data = await leesJson(url) as { spelers?: unknown } | null
    return Array.isArray(data?.spelers) ? data.spelers as StopSpeler[] : []
  } catch {
    return []
  }
}

// Action needed lines per competition id; one competition with wedstrijdId. On any error: empty.
export async function laadStopActies(wedstrijdId?: string): Promise<Record<string, StopActie>> {
  try {
    const data = await leesJson(wedstrijdId ? `/api/stop-verzoeken?wedstrijd_id=${encodeURIComponent(wedstrijdId)}` : '/api/stop-verzoeken')
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    const overzicht: Record<string, StopActie> = {}
    for (const [id, waarde] of Object.entries(data as Record<string, unknown>)) {
      const w = waarde as Partial<StopActie> | null
      if (w && typeof w.naam === 'string' && Array.isArray(w.open) && Array.isArray(w.gestopt)) overzicht[id] = { naam: w.naam, open: w.open, gestopt: w.gestopt }
    }
    return overzicht
  } catch {
    return {}
  }
}

export type StopAfhandeling = { ok: true; mail?: 'verstuurd' | 'niet_verstuurd' | 'overgeslagen' } | { ok: false; status: number; fout: string }

// Confirm ('bevestigen') or decline ('afwijzen') one open request. Never throws.
export async function handelStopVerzoekAf(wedstrijdId: string, verzoekId: string, actie: 'bevestigen' | 'afwijzen'): Promise<StopAfhandeling> {
  try {
    const response = await fetch(`/api/wedstrijden/${encodeURIComponent(wedstrijdId)}/stop-verzoeken/${encodeURIComponent(verzoekId)}/${actie}`, {
      method: 'POST', cache: 'no-store',
    })
    const data = await response.json().catch(() => null) as { ok?: unknown; mail?: unknown; fout?: unknown } | null
    if (response.ok && data?.ok === true) {
      const mail = data.mail === 'verstuurd' || data.mail === 'niet_verstuurd' || data.mail === 'overgeslagen' ? data.mail : undefined
      return { ok: true, mail }
    }
    return { ok: false, status: response.status, fout: typeof data?.fout === 'string' ? data.fout : 'Could not handle the request. Please try again.' }
  } catch {
    return { ok: false, status: 0, fout: 'Could not handle the request. Please try again.' }
  }
}
