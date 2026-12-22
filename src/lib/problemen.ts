// Court problems that captains report, and changing the captain of a match: messages and helpers for the
// admin routes. Server only (service-role client). Labels and types: lib/problemen-weergave.ts.
// Never log a note or a name; log only error codes and messages (logProbleemFout).
import { createClient as createAdmin, type SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

// Labels and response types are shared with the admin pages (browser-safe).
export {
  PROBLEEM_LABELS, PROBLEEM_REDENEN, probleemLabel,
  type CaptainKandidaat, type CaptainKeuze, type OpenProbleem, type ProbleemReden,
} from '@/lib/problemen-weergave'

export type ProbleemStatus = 'open' | 'opgelost'

// What public.wijzig_captain returns. Never sent to the browser as is.
export type WijzigCaptainUitkomst =
  | 'gewijzigd' | 'niet_gevonden' | 'niet_actief' | 'ronde_gesloten' | 'heeft_uitslag' | 'zelfde_captain' | 'geen_speler_in_match'

export const CAPTAIN_MELDINGEN = {
  geenProfiel: 'This player has no RacketComp profile and cannot enter the reservation in the app.',
  ongeldigeSpeler: 'Choose a player.',
  nietGevonden: 'Match not found.',
  nietActief: 'This competition is not active, so the captain cannot be changed.',
  rondeGesloten: 'This round is closed, so the captain cannot be changed.',
  heeftUitslag: 'This match already has a result, so the captain cannot be changed.',
  zelfdeCaptain: 'This player is already the captain of this match.',
  geenSpelerInMatch: 'This player cannot be captain of this match: they do not play in it, are absent or have a substitute.',
}

export const PROBLEEM_MELDINGEN = {
  wedstrijdNietGevonden: 'Competition not found.',
  probleemNietGevonden: 'Problem not found.',
  nietOpen: 'This problem is already solved.',
  serverfout: 'Something went wrong. Please try again.',
}

export function adminClient(): SupabaseClient {
  return createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
}

export function antwoord(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function probleemFout(fout: string, status: number) {
  return antwoord({ fout }, status)
}

// For the responses of the shared access checks, which do not set it themselves.
export function zonderCache(response: NextResponse) {
  response.headers.set('Cache-Control', 'no-store')
  return response
}

// Logs an error with its code and at most 200 characters of its message, nothing else.
export function logProbleemFout(stap: string, fout: unknown) {
  const f = (fout ?? {}) as { code?: unknown; message?: unknown }
  const code = typeof f.code === 'string' && f.code ? f.code : 'unknown'
  const bericht = typeof f.message === 'string' ? f.message.slice(0, 200) : ''
  console.error(`Court problems: ${stap} failed:`, code, bericht)
}

type Naam = { voornaam: string | null; achternaam: string | null }

export function spelerNaam(speler: Naam | null | undefined): string | null {
  return [speler?.voornaam, speler?.achternaam]
    .filter((deel): deel is string => typeof deel === 'string' && deel.trim() !== '')
    .map((deel) => deel.trim())
    .join(' ') || null
}

export function een<T>(waarde: T | T[] | null | undefined): T | null {
  return Array.isArray(waarde) ? waarde[0] ?? null : waarde ?? null
}
