// Who gets a mail about a competition: the Initiator, else the organization's administrators. Server only.
// A copy of the recipient logic in lib/initiator-ontvangers.ts of the home app: change in both places.
import type { SupabaseClient } from '@supabase/supabase-js'

export const emailPatroon = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type MailOntvanger = { email: string; naam: string | null }

export type MailOntvangers = { rol: 'initiator' | 'beheerder'; ontvangers: MailOntvanger[] }

export function adres(waarde: unknown) {
  return typeof waarde === 'string' ? waarde.trim().toLowerCase() : ''
}

export function volledigeNaam(...delen: unknown[]) {
  return delen
    .filter((deel): deel is string => typeof deel === 'string' && deel.trim() !== '')
    .map((deel) => deel.trim())
    .join(' ') || null
}

// The Initiator (wedstrijden.organisator_id -> gebruikers_platform), always when their address is valid, also
// when that address belongs to a Super Admin. Without one, or without a valid address, the organization's
// administrators (gebruikers with rol 'beheerder', not demo accounts); in that fallback an address of a Super
// Admin (gebruikers.rol 'admin') is always left out. Addresses are lower-cased and deduplicated.
// ontvangers can be empty: then nobody can be mailed. Throws on a database error.
export async function mailOntvangers(admin: SupabaseClient, { wedstrijdId, clubId }: { wedstrijdId: string; clubId: string }): Promise<MailOntvangers> {
  const { data: wedstrijd, error: wedstrijdFout } = await admin
    .from('wedstrijden')
    .select('organisator_id')
    .eq('id', wedstrijdId)
    .maybeSingle()
  if (wedstrijdFout) throw wedstrijdFout

  const lijst: MailOntvanger[] = []
  const voegToe = (email: unknown, naam: string | null, uitgesloten?: Set<string>) => {
    const to = adres(email)
    if (!emailPatroon.test(to) || uitgesloten?.has(to) || lijst.some((o) => o.email === to)) return
    lijst.push({ email: to, naam })
  }

  const organisatorId = wedstrijd?.organisator_id as string | null | undefined
  if (organisatorId) {
    const { data, error } = await admin
      .from('gebruikers_platform')
      .select('email, voornaam, achternaam')
      .eq('id', organisatorId)
      .maybeSingle()
    if (error) throw error
    if (data) voegToe(data.email, volledigeNaam(data.voornaam, data.achternaam))
  }
  if (lijst.length > 0) return { rol: 'initiator', ontvangers: lijst }

  // Fallback only. A Super Admin can also have a 'beheerder' row with the same address, so their addresses are
  // left out explicitly, not just by the role filter.
  const [beheerders, superAdmins] = await Promise.all([
    admin.from('gebruikers').select('email, naam').eq('club_id', clubId).eq('rol', 'beheerder').eq('is_demo', false),
    admin.from('gebruikers').select('email').eq('rol', 'admin'),
  ])
  if (beheerders.error) throw beheerders.error
  if (superAdmins.error) throw superAdmins.error
  const uitgesloten = new Set((superAdmins.data ?? []).map((rij) => adres(rij.email)).filter(Boolean))
  for (const rij of beheerders.data ?? []) voegToe(rij.email, volledigeNaam(rij.naam), uitgesloten)
  return { rol: 'beheerder', ontvangers: lijst }
}
