import { NextResponse } from 'next/server'
import { spelerFout, spelerToegang } from '@/lib/speler-toegang'
import { foutCode } from '@/lib/foutcode'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

// POST /api/spelers/[id]/deblokkeer
// Unblocks a blocked player: status back to 'Actief'. No participant check.
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  try {
    const toegang = await spelerToegang(params.id)
    if (!toegang.ok) return toegang.response
    const { admin, speler } = toegang
    if (speler.status !== 'Geblokkeerd') return spelerFout('This player is not blocked.', 409)

    const { error } = await admin
      .from('spelers')
      .update({ status: 'Actief' })
      .eq('id', speler.id)
      .eq('status', 'Geblokkeerd')
    if (error) {
      console.error('Unblock player failed:', foutCode(error))
      return spelerFout('Could not unblock this player.', 500)
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('Unblock player failed:', foutCode(e))
    return spelerFout('Something went wrong. Please try again.', 500)
  }
}
