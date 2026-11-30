import { NextResponse } from 'next/server'
import { spelerFout, spelerToegang } from '@/lib/speler-toegang'
import { foutCode } from '@/lib/foutcode'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

// POST /api/spelers/[id]/blokkeer
// Blocks a player (spelers.status 'Geblokkeerd'). This is the only way to block a player.
// Blocked players are not offered in the competition player picker and keep appearing in existing
// results and standings. Not possible while the player is a participant in a competition that is not finished.
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  try {
    const toegang = await spelerToegang(params.id)
    if (!toegang.ok) return toegang.response
    const { admin, speler } = toegang
    if (speler.status === 'Geblokkeerd') return NextResponse.json({ ok: true })

    const { data: deelnames, error: deelnameFout } = await admin
      .from('deelnames')
      .select('wedstrijd_id, wedstrijden!inner(naam, status)')
      .eq('speler_id', speler.id)
      .eq('uitnodiging_status', 'bevestigd')
      .neq('wedstrijden.status', 'Afgesloten')
    if (deelnameFout) {
      console.error('Block player check failed:', foutCode(deelnameFout))
      return spelerFout('Something went wrong. Please try again.', 500)
    }
    if ((deelnames ?? []).length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const namen = (deelnames as any[]).map(d => (Array.isArray(d.wedstrijden) ? d.wedstrijden[0] : d.wedstrijden)?.naam).filter(Boolean)
      return spelerFout(`This player is a participant in a competition that is not finished (${namen.join(', ')}) and cannot be blocked.`, 409)
    }

    const { error } = await admin.from('spelers').update({ status: 'Geblokkeerd' }).eq('id', speler.id)
    if (error) {
      console.error('Block player failed:', foutCode(error))
      return spelerFout('Could not block this player.', 500)
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('Block player failed:', foutCode(e))
    return spelerFout('Something went wrong. Please try again.', 500)
  }
}
