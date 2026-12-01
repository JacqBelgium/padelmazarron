// Access check for the player routes (block / unblock). Server only.
import { createClient as createAdmin, type SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/invallers'

export function spelerFout(tekst: string, status: number) {
  return NextResponse.json({ fout: tekst }, { status })
}

// Logged in, not a demo user, and the player belongs to the user's organization (a Super Admin may act
// on any organization). A player of another organization answers like a player that does not exist.
export async function spelerToegang(spelerId: string): Promise<
  | { ok: true; admin: SupabaseClient; speler: { id: string; club_id: string; status: string } }
  | { ok: false; response: NextResponse }
> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: spelerFout('Not logged in.', 401) }
  if (!isUuid(spelerId)) return { ok: false, response: spelerFout('Invalid input.', 400) }

  const { data: gebruiker } = await supabase
    .from('gebruikers')
    .select('club_id, rol, is_demo')
    .eq('auth_id', user.id)
    .maybeSingle()
  if (!gebruiker) return { ok: false, response: spelerFout('Not allowed.', 403) }
  if (gebruiker.is_demo) return { ok: false, response: spelerFout('Not allowed in demo mode.', 403) }

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data: speler } = await admin.from('spelers').select('id, club_id, status').eq('id', spelerId).maybeSingle()
  if (!speler || (gebruiker.rol !== 'admin' && speler.club_id !== gebruiker.club_id))
    return { ok: false, response: spelerFout('Player not found.', 404) }

  return { ok: true, admin, speler }
}
