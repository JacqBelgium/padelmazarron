import { clubToegang, clubToegangFout } from '@/lib/club-toegang'
import { PROBLEEM_MELDINGEN, antwoord, een, logProbleemFout, probleemFout, zonderCache } from '@/lib/problemen'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

type WedstrijdEmbed = { club_id: string }

// GET /api/problemen: { [wedstrijd_id]: number of open court problems } for the logged-in user's own
// organization only. Competitions without open problems are left out. Read access: a demo user may read.
export async function GET() {
  try {
    const toegang = await clubToegang({ schrijven: false })
    if (!toegang.ok) return zonderCache(clubToegangFout(toegang.reden))
    const { admin, clubId } = toegang

    const { data, error } = await admin
      .from('baan_problemen')
      .select('wedstrijd_id, wedstrijden!inner(club_id)')
      .eq('status', 'open')
      .eq('wedstrijden.club_id', clubId)
    if (error) {
      logProbleemFout('problem counts', error)
      return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
    }

    const aantallen: Record<string, number> = {}
    for (const rij of (data ?? []) as unknown as { wedstrijd_id: string; wedstrijden: WedstrijdEmbed | WedstrijdEmbed[] | null }[]) {
      // Checked again in code: only competitions of this organization.
      if (een(rij.wedstrijden)?.club_id !== clubId) continue
      aantallen[rij.wedstrijd_id] = (aantallen[rij.wedstrijd_id] ?? 0) + 1
    }
    return antwoord(aantallen)
  } catch (fout) {
    logProbleemFout('problem counts', fout)
    return probleemFout(PROBLEEM_MELDINGEN.serverfout, 500)
  }
}
