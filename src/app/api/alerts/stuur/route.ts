import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { requireWedstrijdAccess } from '@/lib/api-auth'
import { foutCode } from '@/lib/foutcode'
import { isUitkomst } from '@/lib/ronde-weergave'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const resend = new Resend(process.env.RESEND_API_KEY)

function escapeHtml(waarde: unknown) {
  return String(waarde ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export async function POST(request: NextRequest) {
  try {
    const { wedstrijd_id, ronde_id } = await request.json()
    if (!wedstrijd_id || !ronde_id) {
      return NextResponse.json({ fout: 'wedstrijd_id and ronde_id are required.' }, { status: 400 })
    }

    const toegang = await requireWedstrijdAccess(wedstrijd_id)
    if (!toegang.ok) return toegang.response

    const admin = createAdmin(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    const { data: ronde } = await admin
      .from('rondes')
      .select('id, ronde_nummer, status')
      .eq('id', ronde_id)
      .eq('wedstrijd_id', wedstrijd_id)
      .maybeSingle()

    if (!ronde) return NextResponse.json({ fout: 'Round not found.' }, { status: 404 })
    if (ronde.status !== 'Open') {
      return NextResponse.json({ fout: 'Reminders can only be sent for a round with status Open.' }, { status: 409 })
    }

    // Matches without a result: no outcome stored (status empty or 'gepland') and no complete score,
    // the same rule as heeftUitkomst() on the admin pages.
    const { data: groepen, error: groepenFout } = await admin
      .from('groepen')
      .select('id, baan_nummer, status, sets(set_nummer, games_team1, games_team2)')
      .eq('ronde_id', ronde_id)
    if (groepenFout) throw groepenFout

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const zonderUitslag = (groepen ?? []).filter((groep: any) => {
      if (isUitkomst(groep.status)) return false
      const sets = (groep.sets ?? []) as { set_nummer: number; games_team1: number | null; games_team2: number | null }[]
      const set = sets.find(s => s.set_nummer === 1) ?? sets[0] ?? null
      return !(set && set.games_team1 !== null && set.games_team2 !== null)
    })
    if (zonderUitslag.length === 0) {
      return NextResponse.json({ fout: 'Every match in this round already has a result, so no reminder was sent.' }, { status: 409 })
    }

    // Haal wedstrijd info op
    const { data: wedstrijd } = await admin
      .from('wedstrijden')
      .select('naam, club_id')
      .eq('id', wedstrijd_id)
      .maybeSingle()

    // Organisation name: the branding name (tenant_config.naam), else the club name, else RacketComp.
    let organisatie = 'RacketComp'
    if (wedstrijd?.club_id) {
      const [{ data: config }, { data: club }] = await Promise.all([
        admin.from('tenant_config').select('naam').eq('club_id', wedstrijd.club_id).maybeSingle(),
        admin.from('clubs').select('naam').eq('id', wedstrijd.club_id).maybeSingle(),
      ])
      organisatie = config?.naam?.trim() || club?.naam?.trim() || organisatie
    }

    const groepenZonderUitslag = []
    for (const groep of zonderUitslag) {
      const { data: groepSpelers } = await admin
        .from('groep_spelers')
        .select('spelers(voornaam, achternaam, email)')
        .eq('groep_id', groep.id)

      groepenZonderUitslag.push({
        baan: groep.baan_nummer,
        groep_id: groep.id,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        spelers: (groepSpelers ?? []).map((gs: any) => gs.spelers).filter(Boolean),
      })
    }

    // Stuur e-mail per speler in niet-gespeelde groepen
    let verzonden = 0
    const emails = new Set<string>()

    for (const groep of groepenZonderUitslag) {
      for (const speler of groep.spelers) {
        if (!speler.email || emails.has(speler.email)) continue
        emails.add(speler.email)

        await resend.emails.send({
          from: process.env.RESEND_FROM_EMAIL!,
          to: speler.email,
          subject: `Reminder: ${wedstrijd?.naam} — Round ${ronde?.ronde_nummer}`,
          html: `
            <h2>Reminder from ${escapeHtml(organisatie)}</h2>
            <p>Dear ${escapeHtml(speler.voornaam)},</p>
            <p>We have not received the results for <strong>Round ${escapeHtml(ronde?.ronde_nummer)}</strong> of <strong>${escapeHtml(wedstrijd?.naam)}</strong> yet.</p>
            <p>Match ${escapeHtml(groep.baan)}: ${groep.spelers.map((s: any) => `${escapeHtml(s.voornaam)} ${escapeHtml(s.achternaam)}`).join(', ')}</p>
            <p>Please pass the results on to the admin of your organisation.</p>
            <p>View the schedule at: <a href="${process.env.NEXT_PUBLIC_APP_URL}">${process.env.NEXT_PUBLIC_APP_URL}</a></p>
            <br>
            <p>Kind regards,<br>${escapeHtml(organisatie)}</p>
          `,
        })

        // Log de alert
        await admin.from('alerts').insert({
          wedstrijd_id,
          ronde_id,
          groep_id: groep.groep_id,
          type: 'herinnering_niet_gestart',
        })

        verzonden++
      }
    }

    return NextResponse.json({
      succes: true,
      groepen_zonder_uitslag: groepenZonderUitslag.length,
      emails_verzonden: verzonden,
    })

  } catch (error) {
    console.error('Alert fout:', foutCode(error))
    return NextResponse.json({ fout: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}