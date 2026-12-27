// Free places and the waiting list for the admin pages: the type, the tile text and the browser call to
// /api/plaats-vrij. Safe for the browser (the server side is lib/wachtlijst.ts). Counts only, never names.

export type PlaatsVrij = { naam: string; vrij: number; wachtlijst: number }

// The line of the Action needed tiles.
export function plaatsVrijTekst(naam: string, wachtlijst: number) {
  return `A place is free in ${naam}, ${wachtlijst} on the waiting list`
}

// Per competition id; one competition with wedstrijdId. On any error: empty, so no tile is shown.
export async function laadPlaatsVrij(wedstrijdId?: string): Promise<Record<string, PlaatsVrij>> {
  try {
    const url = wedstrijdId ? `/api/plaats-vrij?wedstrijd_id=${encodeURIComponent(wedstrijdId)}` : '/api/plaats-vrij'
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) return {}
    const data: unknown = await response.json()
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    const overzicht: Record<string, PlaatsVrij> = {}
    for (const [id, waarde] of Object.entries(data as Record<string, unknown>)) {
      const w = waarde as Partial<PlaatsVrij> | null
      if (w && typeof w.naam === 'string' && typeof w.vrij === 'number' && typeof w.wachtlijst === 'number' && w.vrij > 0 && w.wachtlijst > 0) {
        overzicht[id] = { naam: w.naam, vrij: w.vrij, wachtlijst: w.wachtlijst }
      }
    }
    return overzicht
  } catch {
    return {}
  }
}
