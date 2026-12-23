// Padel level labels, copied from the home app (lib/niveaus.ts, padelNiveaus): change in both places.
// 1 is the strongest level, 9 the weakest. Only padel has a level scale so far. Browser-safe.

export const PADEL_NIVEAU_LABELS: Record<number, string> = {
  9: 'Beginner (new to padel)',
  8: 'Beginner',
  7: 'Lower intermediate',
  6: 'Intermediate',
  5: 'Advanced',
  4: 'Upper advanced',
  3: 'Sub-top',
  2: 'National top',
  1: 'Elite / Pro',
}

// The label of a padel level, or null for anything that is not a level of 1 to 9.
export function padelNiveauLabel(niveau: unknown): string | null {
  return typeof niveau === 'number' && Number.isInteger(niveau) ? PADEL_NIVEAU_LABELS[niveau] ?? null : null
}

// "6 - Intermediate", as in the home app's level picker (niveauOptionText).
export function niveauTekst(niveau: number, label: string) {
  return `${niveau} - ${label}`
}
