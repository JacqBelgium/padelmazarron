// Court reservations per match (groep): types, column lists, messages and server-side validation.
// Never log place, link, price or note; log only error codes and messages (logReserveringFout).
import { createClient as createAdmin, type SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/invallers'
import { formatDatum } from '@/lib/ronde-weergave'

export type ReserveringStatus = 'gereserveerd' | 'geannuleerd'

export interface Baanreservering {
  id: string
  groep_id: string
  status: ReserveringStatus
  datum: string
  starttijd: string
  locatie_id: string | null
  plaats: string
  baan: string | null
  prijs_totaal: number | string | null
  booking_link: string | null
  opmerking: string | null
  ingevuld_door: 'beheerder' | 'captain'
  gemaakt_op: string | null
  gewijzigd_op: string | null
}

// The columns returned to the admin pages. Never select '*', and never add gewijzigd_door or gewijzigd_door_rol.
export const RESERVERING_KOLOMMEN =
  'id, groep_id, status, datum, starttijd, locatie_id, plaats, baan, prijs_totaal, booking_link, opmerking, ingevuld_door, gemaakt_op, gewijzigd_op'

export const MELDINGEN = {
  ongeldigeInvoer: 'Invalid input.',
  wedstrijdNietGevonden: 'Match not found.',
  locatieNietGevonden: 'Location not found.',
  geenReservering: 'This match has no reservation.',
  nietGestart: 'The competition has not started yet.',
  rondeGesloten: 'This round is closed.',
  serverfout: 'Something went wrong. Please try again.',
}

export function reserveringFout(fout: string, status: number) {
  return NextResponse.json({ fout }, { status, headers: { 'Cache-Control': 'no-store' } })
}

// Logs a database error with its code and at most 200 characters of its message, nothing else.
export function logReserveringFout(stap: string, fout: unknown) {
  const f = (fout ?? {}) as { code?: unknown; message?: unknown }
  const code = typeof f.code === 'string' && f.code ? f.code : 'unknown'
  const bericht = typeof f.message === 'string' ? f.message.slice(0, 200) : ''
  console.error(`Court reservations: ${stap} failed:`, code, bericht)
}

export function adminClient(): SupabaseClient {
  return createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
}

// ── Validation ────────────────────────────────────────────

type Resultaat<T> = { ok: true; waarde: T } | { ok: false; fout: string }

// Trim; empty becomes null. Anything other than a string (or null) is invalid.
function tekst(waarde: unknown, label: string): Resultaat<string | null> {
  if (waarde === null || waarde === undefined) return { ok: true, waarde: null }
  if (typeof waarde !== 'string') return { ok: false, fout: `${label} is not valid.` }
  const t = waarde.trim()
  return { ok: true, waarde: t === '' ? null : t }
}

function optioneel(waarde: unknown, label: string, max: number): Resultaat<string | null> {
  const r = tekst(waarde, label)
  if (r.ok && r.waarde !== null && r.waarde.length > max) return { ok: false, fout: `${label} can be at most ${max} characters.` }
  return r
}

function datum(waarde: unknown): Resultaat<string> {
  const r = tekst(waarde, 'Date')
  if (!r.ok) return r
  if (r.waarde === null) return { ok: false, fout: 'Date is required.' }
  const m = r.waarde.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const ongeldig = { ok: false as const, fout: 'Enter a valid date.' }
  if (!m) return ongeldig
  const [j, mnd, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(Date.UTC(j, mnd - 1, d))
  if (dt.getUTCFullYear() !== j || dt.getUTCMonth() !== mnd - 1 || dt.getUTCDate() !== d) return ongeldig
  return { ok: true, waarde: r.waarde }
}

function starttijd(waarde: unknown): Resultaat<string> {
  const r = tekst(waarde, 'Start time')
  if (!r.ok) return r
  if (r.waarde === null) return { ok: false, fout: 'Start time is required.' }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.waarde)) return { ok: false, fout: 'Enter a valid start time (HH:MM, 24-hour).' }
  return { ok: true, waarde: r.waarde }
}

function prijs(waarde: unknown): Resultaat<number | null> {
  const ongeldig = { ok: false as const, fout: 'Total price must be an amount from 0 to 9999 with at most 2 decimals.' }
  let t: string
  if (waarde === null || waarde === undefined) return { ok: true, waarde: null }
  if (typeof waarde === 'number') {
    if (!Number.isFinite(waarde)) return ongeldig
    t = String(waarde)
  } else if (typeof waarde === 'string') {
    t = waarde.trim().replace(',', '.')
    if (t === '') return { ok: true, waarde: null }
  } else {
    return ongeldig
  }
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return ongeldig
  const bedrag = Number(t)
  if (bedrag < 0 || bedrag > 9999) return ongeldig
  return { ok: true, waarde: bedrag }
}

function bookingLink(waarde: unknown): Resultaat<string | null> {
  const r = tekst(waarde, 'Booking link')
  if (!r.ok || r.waarde === null) return r
  const ongeldig = { ok: false as const, fout: 'Enter a valid booking link starting with http:// or https://.' }
  let invoer = r.waarde
  if (/\s/.test(invoer)) return ongeldig
  // Without a scheme, https:// is added. Any other scheme is refused.
  if (!/^https?:\/\//i.test(invoer)) {
    if (invoer.includes('://')) return ongeldig
    invoer = `https://${invoer}`
  }
  let url: URL
  try {
    url = new URL(invoer)
  } catch {
    return ongeldig
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return ongeldig
  if (url.username || url.password) return { ok: false, fout: 'A booking link cannot contain a user name or password.' }
  if (!url.hostname) return ongeldig
  const genormaliseerd = url.toString()
  if (genormaliseerd.length > 500) return { ok: false, fout: 'Booking link can be at most 500 characters.' }
  return { ok: true, waarde: genormaliseerd }
}

// Validated input. When locatie_id is set, plaats is filled in by the route with the location's name.
export interface ReserveringInvoer {
  datum: string
  starttijd: string
  locatie_id: string | null
  plaats: string | null
  baan: string | null
  prijs_totaal: number | null
  booking_link: string | null
  opmerking: string | null
}

// Validates and normalizes the input. Unknown fields are ignored; empty optional fields become null.
// Place: a chosen locatie_id (the route checks it belongs to the club), or free text of 2 to 200 characters.
export function valideerReservering(invoer: unknown): { ok: true; waarden: ReserveringInvoer } | { ok: false; fout: string } {
  if (!invoer || typeof invoer !== 'object' || Array.isArray(invoer)) return { ok: false, fout: MELDINGEN.ongeldigeInvoer }
  const b = invoer as Record<string, unknown>

  const d = datum(b.datum)
  if (!d.ok) return d
  const t = starttijd(b.starttijd)
  if (!t.ok) return t

  const loc = tekst(b.locatie_id, 'Location')
  if (!loc.ok) return loc
  if (loc.waarde !== null && !isUuid(loc.waarde)) return { ok: false, fout: MELDINGEN.locatieNietGevonden }

  let plaats: string | null = null
  if (loc.waarde === null) {
    const p = tekst(b.plaats, 'Place')
    if (!p.ok) return p
    if (p.waarde === null) return { ok: false, fout: 'Place is required. Choose a location or enter a place.' }
    if (p.waarde.length < 2 || p.waarde.length > 200) return { ok: false, fout: 'Place must be 2 to 200 characters.' }
    plaats = p.waarde
  }

  const baan = optioneel(b.baan, 'Court', 30)
  if (!baan.ok) return baan
  const pr = prijs(b.prijs_totaal)
  if (!pr.ok) return pr
  const link = bookingLink(b.booking_link)
  if (!link.ok) return link
  const opmerking = optioneel(b.opmerking, 'Notes', 500)
  if (!opmerking.ok) return opmerking

  return {
    ok: true,
    waarden: {
      datum: d.waarde,
      starttijd: t.waarde,
      locatie_id: loc.waarde,
      plaats,
      baan: baan.waarde,
      prijs_totaal: pr.waarde,
      booking_link: link.waarde,
      opmerking: opmerking.waarde,
    },
  }
}

// The date must lie within the round, start and end included. No check when the round has no period.
export function datumBuitenRonde(d: string, start: string | null, eind: string | null): string | null {
  if (!start || !eind) return null
  if (d < start.slice(0, 10) || d > eind.slice(0, 10))
    return `The date must be within the round (${formatDatum(start)} - ${formatDatum(eind)}).`
  return null
}

// ── Match context ─────────────────────────────────────────

export interface GroepContext {
  groepId: string
  rondeStatus: string
  rondeStart: string | null
  rondeEind: string | null
  wedstrijdStatus: string
  clubId: string
}

// The match with its round and competition, only when it belongs to this competition; null otherwise.
export async function laadGroepContext(admin: SupabaseClient, wedstrijdId: string, groepId: string):
  Promise<{ ok: true; ctx: GroepContext | null } | { ok: false }> {
  if (!isUuid(groepId)) return { ok: true, ctx: null }
  const { data, error } = await admin
    .from('groepen')
    .select('id, rondes!inner(status, start_datum, eind_datum, wedstrijd_id, wedstrijden!inner(status, club_id))')
    .eq('id', groepId)
    .eq('rondes.wedstrijd_id', wedstrijdId)
    .maybeSingle()
  if (error) {
    logReserveringFout('match lookup', error)
    return { ok: false }
  }
  if (!data) return { ok: true, ctx: null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = data as any
  const ronde = Array.isArray(g.rondes) ? g.rondes[0] : g.rondes
  const wedstrijd = Array.isArray(ronde?.wedstrijden) ? ronde.wedstrijden[0] : ronde?.wedstrijden
  if (!ronde || !wedstrijd || ronde.wedstrijd_id !== wedstrijdId) return { ok: true, ctx: null }
  return {
    ok: true,
    ctx: {
      groepId: g.id,
      rondeStatus: ronde.status,
      rondeStart: ronde.start_datum ?? null,
      rondeEind: ronde.eind_datum ?? null,
      wedstrijdStatus: wedstrijd.status,
      clubId: wedstrijd.club_id,
    },
  }
}

// Writing needs an active competition and a round that is not closed. Returns the error response or null.
export function schrijfFout(ctx: GroepContext): NextResponse | null {
  if (ctx.wedstrijdStatus !== 'Actief') return reserveringFout(MELDINGEN.nietGestart, 409)
  if (ctx.rondeStatus === 'Afgesloten') return reserveringFout(MELDINGEN.rondeGesloten, 409)
  return null
}
