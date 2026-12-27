import { createClient as createAdmin, type SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { resendVerstuurder } from '@/lib/herinnering-cron'
import { basisUrl } from '@/lib/herinnering-email'
import { isTestCompetitie } from '@/lib/labels'
import {
  bevestigdeActieven, demoClubIds, logWachtlijstFout, mailNieuweDeelnemer, VEREISTE_TEKSTVERSIE,
} from '@/lib/wachtlijst'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const uuidPatroon = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MELDINGEN = {
  ongeldig: 'uitnodiging_id is required.',
  nietGevonden: 'Competition not found.',
  gestart: 'Players can only be added before the competition starts.',
  demo: 'Players cannot be added to a demo or test competition.',
  uitnodigingOnbekend: 'Invitation not found.',
  nietOpWachtlijst: 'This player is no longer on the waiting list.',
  spelerOnbekend: 'Player not found in this organization.',
  nietActief: 'This player is not active in your organization.',
  vol: 'The competition is full. Remove a participant first.',
  netVol: 'The competition just became full, so the player was not added.',
  oudeVoorwaarden: 'This player has not accepted the current terms. Use Withdraw and invite the player again, so they can accept them.',
  serverfout: 'Could not add the player. Please try again.',
}

const fout = (bericht: string, status: number) => NextResponse.json({ fout: bericht }, { status })

// The newest competitie_communicatie consent row of this profile: given and for the current text version?
async function heeftHuidigeToestemming(admin: SupabaseClient, profielId: string | null): Promise<boolean> {
  if (!profielId) return false
  const { data, error } = await admin
    .from('toestemmingen')
    .select('gegeven, tekstversie, tijdstip')
    .eq('profiel_id', profielId)
    .eq('doel', 'competitie_communicatie')
    .order('tijdstip', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data?.gegeven === true && data?.tekstversie === VEREISTE_TEKSTVERSIE
}

// POST { uitnodiging_id }: the Initiator moves one waiting-list player into a Concept competition. The player
// already accepted the invitation (and the consent text) when they went on the waiting list. Same access as the
// other competition routes, never in demo. Safe to repeat: a player who is already in gets ok without a new mail.
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => null)
    const uitnodigingId = typeof body?.uitnodiging_id === 'string' ? body.uitnodiging_id.trim() : ''
    if (!uuidPatroon.test(uitnodigingId)) return fout(MELDINGEN.ongeldig, 400)

    const toegang = await wedstrijdToegang(params.id)
    if (!toegang.ok) {
      const status = toegang.reden === 'niet_ingelogd' ? 401 : toegang.reden === 'niet_gevonden' ? 404 : 403
      return fout(toegang.reden === 'demo' ? 'Not allowed in demo mode.' : toegang.reden === 'niet_gevonden' ? MELDINGEN.nietGevonden : 'Not allowed.', status)
    }

    const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

    const { data: wedstrijd, error: wedstrijdFout } = await admin
      .from('wedstrijden').select('id, naam, status, club_id, max_deelnemers').eq('id', params.id).maybeSingle()
    if (wedstrijdFout) throw wedstrijdFout
    if (!wedstrijd) return fout(MELDINGEN.nietGevonden, 404)
    if (wedstrijd.status !== 'Concept') return fout(MELDINGEN.gestart, 409)
    if (isTestCompetitie(wedstrijd.naam) || (await demoClubIds(admin, [wedstrijd.club_id])).has(wedstrijd.club_id)) return fout(MELDINGEN.demo, 409)
    const max = Number(wedstrijd.max_deelnemers ?? 0)

    const { data: uitnodiging, error: uitnodigingFout } = await admin
      .from('uitnodigingen').select('id, wedstrijd_id, speler_id, status, email').eq('id', uitnodigingId).maybeSingle()
    if (uitnodigingFout) throw uitnodigingFout
    if (!uitnodiging || uitnodiging.wedstrijd_id !== params.id) return fout(MELDINGEN.uitnodigingOnbekend, 404)

    const { data: speler, error: spelerFout } = uitnodiging.speler_id
      ? await admin.from('spelers').select('id, club_id, status, email, voornaam, profiel_id').eq('id', uitnodiging.speler_id).maybeSingle()
      : { data: null, error: null }
    if (spelerFout) throw spelerFout
    if (!speler || speler.club_id !== wedstrijd.club_id) return fout(MELDINGEN.spelerOnbekend, 404)

    const { data: bestaand, error: bestaandFout } = await admin
      .from('deelnames').select('id, uitnodiging_status, bevestigd_op')
      .eq('wedstrijd_id', params.id).eq('speler_id', speler.id).maybeSingle()
    if (bestaandFout) throw bestaandFout

    if (uitnodiging.status !== 'wachtlijst') {
      // A second click after success: nothing to do, and no second mail.
      if (uitnodiging.status === 'geaccepteerd' && bestaand?.uitnodiging_status === 'bevestigd') {
        return NextResponse.json({ ok: true, al_deelnemer: true, mail: 'niet_nodig' })
      }
      return fout(MELDINGEN.nietOpWachtlijst, 409)
    }
    if (speler.status !== 'Actief') return fout(MELDINGEN.nietActief, 409)

    const tellen = async () => (await bevestigdeActieven(admin, [params.id])).get(params.id) ?? 0
    if ((await tellen()) >= max) return fout(MELDINGEN.vol, 409)
    if (!(await heeftHuidigeToestemming(admin, (speler.profiel_id as string | null) ?? null))) return fout(MELDINGEN.oudeVoorwaarden, 409)

    // 1. Claim the invitation: only one request can move it from 'wachtlijst' to 'geaccepteerd'.
    const { data: geclaimd, error: claimFout } = await admin
      .from('uitnodigingen').update({ status: 'geaccepteerd' }).eq('id', uitnodigingId).eq('status', 'wachtlijst').select('id')
    if (claimFout) { logWachtlijstFout('invitation update', claimFout); return fout(MELDINGEN.serverfout, 500) }
    if ((geclaimd?.length ?? 0) === 0) return fout(MELDINGEN.nietOpWachtlijst, 409)

    const terugUitnodiging = async () => {
      const { error } = await admin.from('uitnodigingen').update({ status: 'wachtlijst' }).eq('id', uitnodigingId).eq('status', 'geaccepteerd')
      if (error) logWachtlijstFout('invitation restore', error)
    }

    // 2. The participation: the existing row (for example 'afgemeld') becomes confirmed, otherwise a new row.
    const nu = new Date().toISOString()
    let nieuwId: string | null = null
    if (bestaand) {
      const { error } = await admin.from('deelnames').update({ uitnodiging_status: 'bevestigd', bevestigd_op: nu }).eq('id', bestaand.id)
      if (error) { logWachtlijstFout('participation update', error); await terugUitnodiging(); return fout(MELDINGEN.serverfout, 500) }
    } else {
      const { data, error } = await admin.from('deelnames')
        .insert({ wedstrijd_id: params.id, speler_id: speler.id, uitnodiging_status: 'bevestigd', bevestigd_op: nu }).select('id').single()
      if (error) { logWachtlijstFout('participation insert', error); await terugUitnodiging(); return fout(MELDINGEN.serverfout, 500) }
      nieuwId = (data?.id as string | undefined) ?? null
    }
    const terugDeelname = async () => {
      const { error } = bestaand
        ? await admin.from('deelnames').update({ uitnodiging_status: bestaand.uitnodiging_status, bevestigd_op: bestaand.bevestigd_op ?? null }).eq('id', bestaand.id)
        : await admin.from('deelnames').delete().eq('id', nieuwId)
      if (error) logWachtlijstFout('participation restore', error)
    }

    // 3. Count again: two clicks for two players at the same moment can go over the maximum. Then undo both.
    let na: number
    try {
      na = await tellen()
    } catch (telFout) {
      logWachtlijstFout('recount', telFout)
      await terugDeelname(); await terugUitnodiging()
      return fout(MELDINGEN.serverfout, 500)
    }
    if (na > max) {
      await terugDeelname(); await terugUitnodiging()
      return fout(MELDINGEN.netVol, 409)
    }

    // 4. Tell the player. A failure never undoes the move.
    const apiKey = process.env.RESEND_API_KEY?.trim()
    const mail = await mailNieuweDeelnemer(apiKey ? resendVerstuurder(apiKey) : null, {
      email: speler.email ?? uitnodiging.email,
      voornaam: typeof speler.voornaam === 'string' ? speler.voornaam.trim() || null : null,
      competitie: wedstrijd.naam?.trim() || 'your competition',
      homeUrl: basisUrl(process.env.HOME_APP_URL),
    })
    return NextResponse.json({ ok: true, al_deelnemer: false, mail })
  } catch (error) {
    logWachtlijstFout('request', error)
    return fout(MELDINGEN.serverfout, 500)
  }
}
