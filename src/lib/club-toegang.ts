// Access check for routes on the level of the organization (club), without a competition. Server only.
import { createClient as createAdmin, type SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export type ClubToegangReden = 'niet_ingelogd' | 'geen_gebruiker' | 'geen_club' | 'demo'

// Logged in, a row in gebruikers and a club_id on that row. Everyone, the Super Admin included, works on
// their own organization. A demo user may read, but not write (schrijven: true).
export async function clubToegang({ schrijven }: { schrijven: boolean }): Promise<
  | { ok: true; admin: SupabaseClient; clubId: string }
  | { ok: false; reden: ClubToegangReden }
> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, reden: 'niet_ingelogd' }

  const { data: gebruiker } = await supabase
    .from('gebruikers')
    .select('club_id, is_demo')
    .eq('auth_id', user.id)
    .maybeSingle()
  if (!gebruiker) return { ok: false, reden: 'geen_gebruiker' }
  if (schrijven && gebruiker.is_demo) return { ok: false, reden: 'demo' }
  if (!gebruiker.club_id) return { ok: false, reden: 'geen_club' }

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  return { ok: true, admin, clubId: gebruiker.club_id }
}

// Turns the reason into a response: 401 not logged in, 403 no admin account or demo, 404 no organization.
export function clubToegangFout(reden: ClubToegangReden): NextResponse {
  switch (reden) {
    case 'niet_ingelogd': return NextResponse.json({ fout: 'Not logged in.' }, { status: 401 })
    case 'demo': return NextResponse.json({ fout: 'Not allowed in demo mode.' }, { status: 403 })
    case 'geen_club': return NextResponse.json({ fout: 'No organization is linked to your account.' }, { status: 404 })
    default: return NextResponse.json({ fout: 'Not allowed.' }, { status: 403 })
  }
}
