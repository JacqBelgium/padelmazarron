// Display of court reservations; safe for client and server. Only uses date, start time, place and court
// (and the total price for the admin pages).

const DAGEN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MAANDEN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 'Thu 18 Dec 2026' from 'yyyy-mm-dd'; '-' when the value is not a date. Computed in UTC, so the
// browser's time zone never shifts the day.
export function reserveringDatum(waarde: string | null | undefined) {
  const m = waarde?.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return '-'
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  if (Number.isNaN(dt.getTime())) return '-'
  return `${DAGEN[dt.getUTCDay()]} ${dt.getUTCDate()} ${MAANDEN[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`
}

// 'HH:MM' from 'HH:MM' or 'HH:MM:SS'.
export function reserveringTijd(waarde: string | null | undefined) {
  return typeof waarde === 'string' ? waarde.slice(0, 5) : ''
}

// The court as shown: 'Court 3' for '3'; a value that already starts with 'Court' is shown as typed.
export function baanTekst(baan: string | null | undefined) {
  const b = baan?.trim()
  if (!b) return null
  return /^court\b/i.test(b) ? b : `Court ${b}`
}

export interface ReserveringKern {
  datum: string
  starttijd: string
  plaats: string
  baan: string | null
}

// 'Thu 18 Dec 2026, 19:00 · PadelMazarron · Court 3' (the court only when filled in).
export function reserveringTekst(r: ReserveringKern) {
  return [`${reserveringDatum(r.datum)}, ${reserveringTijd(r.starttijd)}`, r.plaats, baanTekst(r.baan)]
    .filter(Boolean)
    .join(' · ')
}

// Reads a price as typed or stored: a comma is accepted as the decimal sign. null when not a valid amount.
export function leesPrijs(waarde: string | number | null | undefined): number | null {
  if (waarde === null || waarde === undefined) return null
  const t = String(waarde).trim().replace(',', '.')
  if (t === '' || !/^\d{1,4}(\.\d{1,2})?$/.test(t)) return null
  const bedrag = Number(t)
  return bedrag >= 0 && bedrag <= 9999 ? bedrag : null
}

// '€6.00 per player': the total price divided by the four players, two decimals. null without a price.
export function prijsPerSpelerTekst(prijsTotaal: string | number | null | undefined) {
  const bedrag = leesPrijs(prijsTotaal === null || prijsTotaal === undefined ? null : Number(prijsTotaal).toFixed(2))
  return bedrag === null ? null : `€${(bedrag / 4).toFixed(2)} per player`
}
