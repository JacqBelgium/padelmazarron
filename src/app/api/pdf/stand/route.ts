import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { korteAchternamenVoorWedstrijd, weergaveNaam } from '@/lib/korte-naam'
import { geenTotalen, inStand, rangschik, STAND_STATUSSEN, telPunten, type PuntRij } from '@/lib/stand'
import { soortVan } from '@/lib/competitie-soort'
import { competitieSoortLabel } from '@/lib/labels'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const wedstrijd_id = searchParams.get('wedstrijd_id')

  if (!wedstrijd_id) return NextResponse.json({ fout: 'wedstrijd_id is required.' }, { status: 400 })

  const admin = createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const { data: wedstrijd } = await admin
    .from('wedstrijden')
    .select('naam, datum_van, toon_forfaits_publiek, status, competitie_soort, club_id')
    .eq('id', wedstrijd_id)
    .maybeSingle()

  // Organization of the competition, for "Organized by": the branding name (tenant_config.naam), else the club
  // name. Read with the service role here, so it works for visitors who are not logged in. The initiator's
  // name is never sent.
  let organisatie = ''
  if (wedstrijd?.club_id) {
    const [{ data: config }, { data: club }] = await Promise.all([
      admin.from('tenant_config').select('naam').eq('club_id', wedstrijd.club_id).maybeSingle(),
      admin.from('clubs').select('naam').eq('id', wedstrijd.club_id).maybeSingle(),
    ])
    organisatie = config?.naam?.trim() || club?.naam?.trim() || ''
  }

  // A competition that has not started (or does not exist) lists no participants.
  const gestart = !!wedstrijd && wedstrijd.status !== 'Concept'
  if (!gestart) {
    return NextResponse.json({ wedstrijd: wedstrijd?.naam ?? '', organisatie, datum: wedstrijd?.datum_van ?? '', gestart: false, titel: '', rijen: [] })
  }

  // Every confirmed participant is listed, and a stopped participant with results so far (lib/stand.ts inStand);
  // totals come from the punten rows (zeros when there are none).
  const [{ data: deelnemers }, { data: punten }] = await Promise.all([
    admin
      .from('deelnames')
      .select('speler_id, uitnodiging_status, spelers(voornaam)')
      .eq('wedstrijd_id', wedstrijd_id)
      .in('uitnodiging_status', STAND_STATUSSEN),
    admin
      .from('punten')
      .select('speler_id, games_gewonnen, set_gewonnen, ronde_id, afwezig')
      .eq('wedstrijd_id', wedstrijd_id)
      .eq('is_invaller', false),
  ])

  const korteNamen = await korteAchternamenVoorWedstrijd(admin, wedstrijd_id)
  const totalen = telPunten((punten ?? []) as PuntRij[])

  const alle = ((deelnemers ?? []) as any[])
    .filter(d => d.spelers && inStand(d, totalen))
    .map(d => ({
      naam: weergaveNaam(d.spelers.voornaam, korteNamen.get(d.speler_id)),
      ...(totalen.get(d.speler_id) ?? geenTotalen()),
    }))

  // One list with every participant, titled by the competition type (Men, Women or Everyone); the type
  // rules make sure every participant fits it. Equal totals share a position. Each row also carries
  // forfaits (missed rounds); it does not affect the ranking.
  // Missed rounds are only public when the initiator allows it; otherwise the field is left out entirely.
  const toonForfaits = wedstrijd?.toon_forfaits_publiek === true
  const zonderForfaits = <T extends { forfaits: number }>(rij: T) => {
    if (toonForfaits) return rij
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { forfaits, ...rest } = rij
    return rest
  }
  const rijen = rangschik(alle).map(zonderForfaits)

  // Geef JSON terug — PDF generatie gebeurt client-side
  return NextResponse.json({
    wedstrijd: wedstrijd?.naam ?? '',
    organisatie,
    datum: wedstrijd?.datum_van ?? '',
    gestart: true,
    titel: competitieSoortLabel(soortVan(wedstrijd)),
    rijen,
  })
}