// Competition type rules, shared by the admin pages and the schedule route.
import type { CompetitieSoort } from '@/types/database'
import { competitieSoortLabel } from '@/lib/labels'

export const COMPETITIE_SOORTEN: readonly CompetitieSoort[] = ['Iedereen', 'Mannen', 'Vrouwen']
export const STANDAARD_COMPETITIE_SOORT: CompetitieSoort = 'Iedereen'

export function isCompetitieSoort(waarde: unknown): waarde is CompetitieSoort {
  return typeof waarde === 'string' && (COMPETITIE_SOORTEN as readonly string[]).includes(waarde)
}

// The stored type, or Everyone when it is empty or unknown (the database default).
export function soortVan(w: { competitie_soort?: string | null } | null | undefined): CompetitieSoort {
  const soort = w?.competitie_soort
  return isCompetitieSoort(soort) ? soort : STANDAARD_COMPETITIE_SOORT
}

// Men: only M. Women: only V. Everyone: M, V and X.
export function pastBijSoort(geslacht: string | null | undefined, soort: CompetitieSoort): boolean {
  if (soort === 'Mannen') return geslacht === 'M'
  if (soort === 'Vrouwen') return geslacht === 'V'
  return true
}

// Message for participants who do not fit the type, or null when everyone fits.
export function nietPassendBericht(namen: string[], soort: CompetitieSoort): string | null {
  if (namen.length === 0) return null
  const lijst = namen.join(', ')
  return `This competition is for ${competitieSoortLabel(soort)} only. ${namen.length === 1 ? 'This participant does' : 'These participants do'} not fit: ${lijst}.`
}
