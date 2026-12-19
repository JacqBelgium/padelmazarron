// Locations of an organization: types, server-side validation and normalization, and messages.
// Contact details (phone, email, contact person) are for administrators only; never log them.
import { NextResponse } from 'next/server'

export interface Locatie {
  id: string
  naam: string
  adres: string | null
  telefoon: string | null
  email: string | null
  contactpersoon: string | null
  website: string | null
  opmerking: string | null
  gemaakt_op: string | null
  gewijzigd_op: string | null
}

export type LocatieWaarden = Partial<Omit<Locatie, 'id' | 'gemaakt_op' | 'gewijzigd_op'>>

// The columns returned to the admin page. Never select '*'.
export const LOCATIE_KOLOMMEN = 'id, naam, adres, telefoon, email, contactpersoon, website, opmerking, gemaakt_op, gewijzigd_op'

export const MAX_LOCATIES_PER_CLUB = 100

export const MELDINGEN = {
  ongeldigeInvoer: 'Invalid input.',
  nietGevonden: 'Location not found.',
  dubbeleNaam: 'A location with this name already exists.',
  teVeel: `Your organization can have at most ${MAX_LOCATIES_PER_CLUB} locations.`,
  inGebruik: 'This location is used by an active competition. Remove it from that competition first.',
  nietsTeWijzigen: 'Nothing to update.',
  serverfout: 'Something went wrong. Please try again.',
}

export function locatieFout(fout: string, status: number) {
  return NextResponse.json({ fout }, { status })
}

// Logs a database error with its code and at most 200 characters of its message, nothing else.
export function logLocatieFout(stap: string, fout: unknown) {
  const f = (fout ?? {}) as { code?: unknown; message?: unknown }
  const code = typeof f.code === 'string' && f.code ? f.code : 'unknown'
  const bericht = typeof f.message === 'string' ? f.message.slice(0, 200) : ''
  console.error(`Locations: ${stap} failed:`, code, bericht)
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const TELEFOON = /^[0-9 +\-().]+$/

type Resultaat = { ok: true; waarde: string | null } | { ok: false; fout: string }

// Trim; empty becomes null. Anything other than a string (or null) is invalid.
function tekst(waarde: unknown, label: string): Resultaat {
  if (waarde === null || waarde === undefined) return { ok: true, waarde: null }
  if (typeof waarde !== 'string') return { ok: false, fout: `${label} is not valid.` }
  const t = waarde.trim()
  return { ok: true, waarde: t === '' ? null : t }
}

function maxLengte(r: Resultaat, max: number, label: string): Resultaat {
  if (r.ok && r.waarde !== null && r.waarde.length > max) return { ok: false, fout: `${label} can be at most ${max} characters.` }
  return r
}

function naam(waarde: unknown): Resultaat {
  const r = tekst(waarde, 'Name')
  if (!r.ok) return r
  if (r.waarde === null) return { ok: false, fout: 'Name is required.' }
  if (r.waarde.length < 2 || r.waarde.length > 100) return { ok: false, fout: 'Name must be 2 to 100 characters.' }
  return r
}

function email(waarde: unknown): Resultaat {
  const r = maxLengte(tekst(waarde, 'E-mail'), 254, 'E-mail')
  if (!r.ok || r.waarde === null) return r
  if (!EMAIL.test(r.waarde)) return { ok: false, fout: 'Enter a valid email address, like name@example.com.' }
  return { ok: true, waarde: r.waarde.toLowerCase() }
}

function telefoon(waarde: unknown): Resultaat {
  const r = maxLengte(tekst(waarde, 'Phone'), 30, 'Phone')
  if (!r.ok || r.waarde === null) return r
  const cijfers = r.waarde.replace(/[^0-9]/g, '').length
  if (!TELEFOON.test(r.waarde) || cijfers < 6)
    return { ok: false, fout: 'Phone can only contain digits, spaces and + - ( ) . and needs at least 6 digits.' }
  return r // kept as typed
}

function website(waarde: unknown): Resultaat {
  const r = tekst(waarde, 'Website')
  if (!r.ok || r.waarde === null) return r
  const ongeldig = { ok: false as const, fout: 'Enter a valid website address starting with http:// or https://.' }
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
  if (url.username || url.password) return { ok: false, fout: 'A website address cannot contain a user name or password.' }
  if (!url.hostname) return ongeldig
  const genormaliseerd = url.toString()
  if (genormaliseerd.length > 500) return { ok: false, fout: 'Website can be at most 500 characters.' }
  return { ok: true, waarde: genormaliseerd }
}

const VELDEN: Record<keyof LocatieWaarden, (waarde: unknown) => Resultaat> = {
  naam,
  adres: (w) => maxLengte(tekst(w, 'Address'), 200, 'Address'),
  telefoon,
  email,
  contactpersoon: (w) => maxLengte(tekst(w, 'Contact person'), 100, 'Contact person'),
  website,
  opmerking: (w) => maxLengte(tekst(w, 'Note'), 500, 'Note'),
}

// Required fields and the name used in their message. Contact person, website and note are optional.
export const VERPLICHTE_VELDEN: [keyof LocatieWaarden, string][] = [
  ['naam', 'Name'],
  ['adres', 'Address'],
  ['telefoon', 'Phone'],
  ['email', 'E-mail'],
]

// The message for the first required field that is empty in these values, or null when all are filled.
export function ontbrekendVerplichtVeld(waarden: LocatieWaarden): string | null {
  for (const [veld, label] of VERPLICHTE_VELDEN) {
    const waarde = waarden[veld]
    if (typeof waarde !== 'string' || waarde.trim() === '') return `${label} is required.`
  }
  return null
}

// Validates and normalizes the input. Unknown fields are ignored; an empty optional field becomes null.
// With gedeeltelijk (PATCH) only the fields present in the input are checked and returned, and the route
// checks the required fields on the final values (stored values plus the change) with ontbrekendVerplichtVeld.
// Otherwise every field is returned and every required field must be filled.
export function valideerLocatie(invoer: unknown, { gedeeltelijk }: { gedeeltelijk: boolean }):
  | { ok: true; waarden: LocatieWaarden }
  | { ok: false; fout: string } {
  if (!invoer || typeof invoer !== 'object' || Array.isArray(invoer)) return { ok: false, fout: MELDINGEN.ongeldigeInvoer }
  const bron = invoer as Record<string, unknown>
  const waarden: LocatieWaarden = {}
  for (const veld of Object.keys(VELDEN) as (keyof LocatieWaarden)[]) {
    if (gedeeltelijk && !(veld in bron)) continue
    const r = VELDEN[veld](bron[veld])
    if (!r.ok) return { ok: false, fout: r.fout }
    const verplicht = VERPLICHTE_VELDEN.find(([v]) => v === veld)
    if (verplicht && r.waarde === null) return { ok: false, fout: `${verplicht[1]} is required.` }
    if (veld === 'naam') waarden.naam = r.waarde as string
    else waarden[veld] = r.waarde
  }
  return { ok: true, waarden }
}
