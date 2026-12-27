import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { wedstrijdToegang } from '@/lib/api-auth'
import { foutCode } from '@/lib/foutcode'
import { STATUS_VOLGORDE, type UitnodigingStatus } from '@/lib/uitnodiging-status'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const PAGINA = 1000
// Same fallback as the home app for old rows without verloopt_op.
const STANDAARD_GELDIGHEID_MS = 14 * 24 * 60 * 60 * 1000

// Invitation status per email address for this competition: only the email (lower case) and the status, plus the
// invitation id when the status is 'wachtlijst' (for 'Add as participant').
// Same access as the other competition routes; read with the service role. Never returns tokens.
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const toegang = await wedstrijdToegang(params.id)
    if (!toegang.ok) return NextResponse.json({ fout: 'Not allowed.' }, { status: toegang.reden === 'niet_ingelogd' ? 401 : 403 })

    const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const nu = Date.now()
    const perEmail = new Map<string, { status: UitnodigingStatus; id: string }>()

    for (let van = 0; ; van += PAGINA) {
      const { data, error } = await admin
        .from('uitnodigingen')
        .select('id, email, status, verloopt_op, created_at')
        .eq('wedstrijd_id', params.id)
        .order('id')
        .range(van, van + PAGINA - 1)
      if (error) throw error

      for (const rij of data ?? []) {
        if (typeof rij.email !== 'string') continue
        // A withdrawn invitation does not count: the player is shown without status and can be invited again.
        if (rij.status === 'ingetrokken') continue
        let status: UitnodigingStatus | null = null
        if (rij.status === 'uitgenodigd') {
          const verloopt = rij.verloopt_op ? new Date(rij.verloopt_op).getTime() : new Date(rij.created_at).getTime() + STANDAARD_GELDIGHEID_MS
          status = Number.isFinite(verloopt) && verloopt > nu ? 'open' : 'verlopen'
        } else if (rij.status === 'wachtlijst' || rij.status === 'geweigerd' || rij.status === 'verlopen' || rij.status === 'geaccepteerd') {
          status = rij.status
        }
        if (!status) continue
        const email = rij.email.trim().toLowerCase()
        const huidig = perEmail.get(email)
        if (!huidig || STATUS_VOLGORDE.indexOf(status) < STATUS_VOLGORDE.indexOf(huidig.status)) perEmail.set(email, { status, id: rij.id as string })
      }
      if (!data || data.length < PAGINA) break
    }

    return NextResponse.json({
      uitnodigingen: [...perEmail].map(([email, { status, id }]) => (status === 'wachtlijst' ? { email, status, wachtlijst_id: id } : { email, status })),
    })
  } catch (error) {
    console.error('Invitation status lookup failed:', foutCode(error))
    return NextResponse.json({ fout: 'Could not load the invitations.' }, { status: 500 })
  }
}
