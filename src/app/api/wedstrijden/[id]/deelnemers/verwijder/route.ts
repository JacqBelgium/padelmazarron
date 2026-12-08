import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { foutCode } from '@/lib/foutcode'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const uuidPatroon = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Invitations that still count; after withdrawing they are 'ingetrokken', so the player can be invited again.
const INTREKBAAR = ['geaccepteerd', 'wachtlijst', 'uitgenodigd']

// Logs a database error of the withdrawal step: only the code and the message, never an email address or token.
function logDatabaseFout(stap: string, fout: { code?: string | null; message?: string | null }) {
  console.error(`Invitation withdrawal ${stap} failed:`, fout.code ?? '-', (fout.message ?? '').slice(0, 200))
}

// Removes one player from a draft competition: deletes exactly that participation (if any) and withdraws the
// player's invitations for this competition. Also used to withdraw an open or waiting-list invitation, when
// there is no participation. One player per call. Same access as the other competition routes, never in demo.
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null)
    const spelerId = typeof body?.speler_id === 'string' ? body.speler_id.trim() : ''
    if (!uuidPatroon.test(spelerId)) return NextResponse.json({ fout: 'speler_id is required.' }, { status: 400 })

    const toegang = await wedstrijdToegang(params.id)
    if (!toegang.ok) {
      const status = toegang.reden === 'niet_ingelogd' ? 401 : toegang.reden === 'niet_gevonden' ? 404 : 403
      const fout = toegang.reden === 'demo' ? 'Not allowed in demo mode.' : toegang.reden === 'niet_gevonden' ? 'Competition not found.' : 'Not allowed.'
      return NextResponse.json({ fout }, { status })
    }

    const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

    const { data: wedstrijd } = await admin.from('wedstrijden').select('club_id, status').eq('id', params.id).maybeSingle()
    if (!wedstrijd) return NextResponse.json({ fout: 'Competition not found.' }, { status: 404 })
    if (wedstrijd.status !== 'Concept')
      return NextResponse.json({ fout: 'Participants can only be removed before the competition starts.' }, { status: 409 })

    const { data: speler } = await admin.from('spelers').select('id, email, club_id').eq('id', spelerId).maybeSingle()
    if (!speler) return NextResponse.json({ fout: 'Player not found.' }, { status: 404 })

    // 1. Exactly this participation (competition + player).
    const { data: verwijderd, error: verwijderFout } = await admin
      .from('deelnames').delete()
      .eq('wedstrijd_id', params.id).eq('speler_id', spelerId)
      .select('id')
    if (verwijderFout) {
      console.error('Participant removal failed:', foutCode(verwijderFout))
      return NextResponse.json({ fout: 'Could not remove the participant. Please try again.' }, { status: 500 })
    }
    const aantalVerwijderd = verwijderd?.length ?? 0

    // A player of another organization can only be handled when they took part in this competition.
    if (speler.club_id !== wedstrijd.club_id && aantalVerwijderd === 0)
      return NextResponse.json({ fout: 'Player not found.' }, { status: 404 })

    // 2. Withdraw the invitations for this player's email address. The open, waiting-list and accepted invitations
    // of this competition are read first and compared on the exact email address (trimmed, lower case) in code,
    // then updated by id. No LIKE pattern, so characters such as + _ % in an address cannot change the match.
    let aantalIngetrokken = 0
    const email = typeof speler.email === 'string' ? speler.email.trim().toLowerCase() : ''
    const nietIngetrokken = aantalVerwijderd > 0
      ? 'The participant was removed, but the invitation could not be withdrawn. Please try again.'
      : 'The invitation could not be withdrawn. Please try again.'
    if (email) {
      const { data: kandidaten, error: zoekFout } = await admin
        .from('uitnodigingen')
        .select('id, email')
        .eq('wedstrijd_id', params.id)
        .in('status', INTREKBAAR)
      if (zoekFout) {
        logDatabaseFout('lookup', zoekFout)
        return NextResponse.json({ fout: nietIngetrokken, verwijderd: aantalVerwijderd }, { status: 500 })
      }

      const ids = (kandidaten ?? [])
        .filter(u => typeof u.email === 'string' && u.email.trim().toLowerCase() === email)
        .map(u => u.id as string)

      if (ids.length > 0) {
        const { data: bijgewerkt, error: intrekFout } = await admin
          .from('uitnodigingen')
          .update({ status: 'ingetrokken' })
          .in('id', ids)
          .in('status', INTREKBAAR)
          .select('id')
        if (intrekFout) {
          logDatabaseFout('update', intrekFout)
          return NextResponse.json({ fout: nietIngetrokken, verwijderd: aantalVerwijderd }, { status: 500 })
        }
        aantalIngetrokken = bijgewerkt?.length ?? 0
        // There is an invitation to withdraw, but no row changed: report it instead of claiming success.
        if (aantalIngetrokken === 0) {
          console.error('Invitation withdrawal update changed 0 rows; matching invitations:', ids.length)
          return NextResponse.json({ fout: nietIngetrokken, verwijderd: aantalVerwijderd }, { status: 500 })
        }
      }
    }

    return NextResponse.json({ verwijderd: aantalVerwijderd, ingetrokken: aantalIngetrokken })
  } catch (error) {
    console.error('Remove participant failed:', foutCode(error))
    return NextResponse.json({ fout: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
