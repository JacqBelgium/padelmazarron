import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { requireWedstrijdAccess } from '@/lib/api-auth'
import { createClient } from '@/lib/supabase/server'
import { foutCode } from '@/lib/foutcode'
import { sportVanWedstrijd } from '@/lib/invallers'
import { MAX_UITNODIGINGEN_PER_KEER } from '@/lib/uitnodiging-status'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const uuidPatroon = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type UitnodigingResultaatCode =
  | 'verstuurd' | 'al_uitgenodigd' | 'al_geaccepteerd' | 'al_deelnemer' | 'wachtlijst' | 'past_niet'
  | 'competitie_gestart' | 'daglimiet' | 'sessie_verlopen' | 'geen_toegang' | 'geen_profiel' | 'ongeldig_adres'
  | 'niet_gevonden' | 'niet_verstuurd' | 'speler_wil_geen_uitnodigingen' | 'fout'

export interface UitnodigingResultaat { speler_id: string; naam: string; code: UitnodigingResultaatCode; tekst: string; ok: boolean }

const TEKSTEN: Record<UitnodigingResultaatCode, string> = {
  verstuurd: 'Invitation sent.',
  al_uitgenodigd: 'Already invited.',
  al_geaccepteerd: 'Already accepted the invitation.',
  al_deelnemer: 'Already a participant.',
  wachtlijst: 'On the waiting list.',
  past_niet: 'Does not fit this competition (Men only or Women only).',
  competitie_gestart: 'The competition has already started, so no new invitations can be sent.',
  daglimiet: 'Daily limit reached (20 invitations per 24 hours). Try again later.',
  sessie_verlopen: 'Your session has expired. Please log in again.',
  geen_toegang: 'You are not allowed to invite for this competition.',
  geen_profiel: 'You need a RacketComp player profile to send invitations.',
  ongeldig_adres: 'This player has no valid email address.',
  niet_gevonden: 'Player not found in this organization.',
  niet_verstuurd: 'Not sent: the daily limit was reached.',
  speler_wil_geen_uitnodigingen: 'This player does not want invitations.',
  fout: 'Could not send the invitation. Please try again.',
}

// Translates the answer of the home app's invitation route into one result code.
function codeVoorAntwoord(status: number, fout: string): UitnodigingResultaatCode {
  if (status === 201) return 'verstuurd'
  if (status === 409) {
    if (fout === 'invitation_exists') return 'al_uitgenodigd'
    if (fout === 'Already accepted') return 'al_geaccepteerd'
    if (fout === 'already_participant') return 'al_deelnemer'
    if (fout === 'On waiting list') return 'wachtlijst'
    if (fout === 'does_not_fit') return 'past_niet'
    if (fout === 'competition_started') return 'competitie_gestart'
    // The player stopped invitations (for this organization or for all): home created nothing.
    if (fout === 'speler_wil_geen_uitnodigingen') return 'speler_wil_geen_uitnodigingen'
    return 'al_uitgenodigd'
  }
  if (status === 429) return 'daglimiet'
  if (status === 401) return 'sessie_verlopen'
  if (status === 403 && fout === 'Forbidden.') return 'geen_profiel'
  if (status === 403) return 'geen_toegang'
  if (status === 400) return 'ongeldig_adres'
  return 'fout'
}

// Invites players from the competition's own organization. The home app creates the invitation and sends the
// email, and checks itself who may invite: it is called with the user's own access token, never a shared secret.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    const wedstrijdId = typeof body?.wedstrijd_id === 'string' ? body.wedstrijd_id.trim() : ''
    const spelerIds: string[] = Array.isArray(body?.speler_ids)
      ? [...new Set((body.speler_ids as unknown[]).filter((x): x is string => typeof x === 'string' && uuidPatroon.test(x)))]
      : []
    if (!uuidPatroon.test(wedstrijdId)) return NextResponse.json({ fout: 'wedstrijd_id is required.' }, { status: 400 })
    if (spelerIds.length === 0) return NextResponse.json({ fout: 'Select at least one player.' }, { status: 400 })
    if (spelerIds.length > MAX_UITNODIGINGEN_PER_KEER)
      return NextResponse.json({ fout: `You can invite at most ${MAX_UITNODIGINGEN_PER_KEER} players at a time.` }, { status: 400 })

    const toegang = await requireWedstrijdAccess(wedstrijdId)
    if (!toegang.ok) return toegang.response

    const homeUrl = process.env.HOME_APP_URL?.trim().replace(/\/+$/, '')
    if (!homeUrl) {
      console.error('HOME_APP_URL is not set; invitations cannot be sent.')
      return NextResponse.json({ fout: 'Invitations are not configured yet (HOME_APP_URL is missing). Please contact the Super Admin.' }, { status: 500 })
    }

    // The user's own access token, from the session cookies (already verified by the access check above).
    const { data: { session } } = await createClient().auth.getSession()
    const accessToken = session?.access_token
    if (!accessToken) return NextResponse.json({ fout: 'Not logged in.' }, { status: 401 })

    const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const { data: wedstrijd } = await admin.from('wedstrijden').select('club_id').eq('id', wedstrijdId).maybeSingle()
    if (!wedstrijd) return NextResponse.json({ fout: 'Competition not found.' }, { status: 404 })

    // Only players of the competition's own organization.
    const { data: spelers, error: spelersFout } = await admin
      .from('spelers')
      .select('id, voornaam, achternaam, email')
      .eq('club_id', wedstrijd.club_id)
      .in('id', spelerIds)
    if (spelersFout) throw spelersFout
    const spelerPerId = new Map((spelers ?? []).map(s => [s.id as string, s]))

    const sport = await sportVanWedstrijd(admin, wedstrijdId, wedstrijd.club_id)

    const resultaten: UitnodigingResultaat[] = []
    const voegToe = (speler_id: string, naam: string, code: UitnodigingResultaatCode) =>
      resultaten.push({ speler_id, naam, code, tekst: TEKSTEN[code], ok: code === 'verstuurd' })

    let gestopt = false
    for (const spelerId of spelerIds) {
      const speler = spelerPerId.get(spelerId)
      const naam = speler ? `${speler.voornaam ?? ''} ${speler.achternaam ?? ''}`.trim() : ''
      if (!speler) { voegToe(spelerId, naam, 'niet_gevonden'); continue }
      if (gestopt) { voegToe(spelerId, naam, 'niet_verstuurd'); continue }
      const email = typeof speler.email === 'string' ? speler.email.trim() : ''
      if (!email) { voegToe(spelerId, naam, 'ongeldig_adres'); continue }

      let code: UitnodigingResultaatCode
      try {
        const antwoord = await fetch(`${homeUrl}/api/uitnodigingen`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ email, wedstrijd_id: wedstrijdId, sport }),
          cache: 'no-store',
          // Never follow a redirect: a cross-origin redirect would drop or forward the Authorization header.
          redirect: 'manual',
          signal: AbortSignal.timeout(20000),
        })
        if ([301, 302, 303, 307, 308].includes(antwoord.status)) {
          let doel = ''
          try { doel = new URL(antwoord.headers.get('location') ?? '', homeUrl).host } catch { doel = 'unknown' }
          console.error('HOME_APP_URL redirects; no invitation sent. Status:', antwoord.status, 'to host:', doel)
          return NextResponse.json({ fout: 'Invitations are misconfigured: HOME_APP_URL redirects to another address. Use the final address, for example https://www.racketcomp.eu.' }, { status: 500 })
        }
        const data = await antwoord.json().catch(() => ({}))
        const fout = typeof data?.error === 'string' ? data.error : typeof data?.fout === 'string' ? data.fout : ''
        code = codeVoorAntwoord(antwoord.status, fout)
        // Only the status and the short error code from home are logged, never the token or the email address.
        if (antwoord.status !== 201) console.error('Home invitation answered:', antwoord.status, fout.slice(0, 60) || '-')
      } catch (error) {
        console.error('Home invitation request failed:', foutCode(error))
        code = 'fout'
      }
      voegToe(spelerId, naam, code)
      // The daily limit applies to every following player too.
      if (code === 'daglimiet') gestopt = true
    }

    return NextResponse.json({ resultaten, verstuurd: resultaten.filter(r => r.ok).length })
  } catch (error) {
    console.error('Invite players failed:', foutCode(error))
    return NextResponse.json({ fout: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
