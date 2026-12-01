import { createClient } from '@supabase/supabase-js'
import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { foutCode } from '@/lib/foutcode'

// Always run on request and never serve Supabase data from a cache.
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }
)

const resend = new Resend(process.env.RESEND_API_KEY)

function generateTemporaryPassword(length = 16) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*?'
  let password = ''

  for (let i = 0; i < length; i += 1) {
    const index = Math.floor(Math.random() * chars.length)
    password += chars[index]
  }

  return password
}

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Only the error code is logged; messages can contain personal data (e.g. an e-mail address).
function errorSummary(error: unknown) {
  return foutCode(error)
}

function missingFields(fields: Record<string, unknown>) {
  return Object.keys(fields).filter((key) => !fields[key]).join(', ')
}

function hasValidOnboardSecret(request: NextRequest) {
  const secret = process.env.ONBOARD_SECRET
  const header = request.headers.get('x-onboard-secret')
  if (!secret || !header) return false

  const expected = Buffer.from(secret)
  const received = Buffer.from(header)
  if (expected.length !== received.length) return false

  return timingSafeEqual(expected, received)
}

export async function POST(request: NextRequest) {
  if (!hasValidOnboardSecret(request)) {
    return NextResponse.json({ fout: 'Not authorized.' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { naam, clubnaam, email, sport, contactpersoon } = body ?? {}
    const resolvedContactpersoon = body?.contactpersoon || body?.naam

    if (!naam || !clubnaam || !email || !sport) {
      console.error(
        `clubs/onboard validation failed: missing field ${missingFields({ naam, clubnaam, email, sport })}`
      )
      return NextResponse.json(
        { fout: 'Name, organization name, email and sport are required.' },
        { status: 400 }
      )
    }

    const trimmedNaam = String(naam).trim()
    const trimmedClubNaam = String(clubnaam).trim()
    const trimmedEmail = String(email).trim()
    const trimmedSport = String(sport).trim()
    const trimmedContactpersoon = String(resolvedContactpersoon ?? trimmedNaam).trim()

    if (!trimmedNaam || !trimmedClubNaam || !trimmedEmail || !trimmedSport || !trimmedContactpersoon) {
      console.error(
        `clubs/onboard validation failed: empty field ${missingFields({
          naam: trimmedNaam,
          clubnaam: trimmedClubNaam,
          email: trimmedEmail,
          sport: trimmedSport,
          contactpersoon: trimmedContactpersoon,
        })}`
      )
      return NextResponse.json(
        { fout: 'Name, email, sport and contact person are required.' },
        { status: 400 }
      )
    }

    if (!isValidEmail(trimmedEmail)) {
      console.error('clubs/onboard validation failed: invalid email')
      return NextResponse.json({ fout: 'Invalid email address.' }, { status: 400 })
    }

    const temporaryPassword = generateTemporaryPassword()

    let clubId: string | null = null
    let authUserId: string | null = null

    try {
      const { data: clubData, error: clubError } = await admin
        .from('clubs')
        .insert({
          naam: trimmedClubNaam,
          sport: trimmedSport,
        })
        .select('id')
        .single()

      if (clubError || !clubData) {
        console.error('clubs/onboard Supabase error creating club', errorSummary(clubError))
        throw clubError ?? new Error('Kon club niet aanmaken')
      }

      clubId = clubData.id

      let authData: { user: { id: string } } | null = null
      let authError: { message?: string; status?: number } | null = null

      const createUserResult = await admin.auth.admin.createUser({
        email: trimmedEmail,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: {
          club_id: clubData.id,
          contactpersoon: trimmedContactpersoon,
          sport: trimmedSport,
        },
      })

      if (createUserResult.data?.user) {
        authData = { user: { id: createUserResult.data.user.id } }
      }
      authError = createUserResult.error

      const authErrorMessage = authError?.message?.toLowerCase() ?? ''

      if (authError && authErrorMessage.includes('email_exists')) {
        console.warn('clubs/onboard user already exists, fetching existing auth user by email', errorSummary(authError))

        const existingUserLookup = await (admin.auth.admin as any).getUserByEmail(trimmedEmail)
        const existingUserData = existingUserLookup?.data
        const existingUserError = existingUserLookup?.error

        if (existingUserError || !existingUserData?.user) {
          console.error('clubs/onboard Supabase error finding existing auth user', errorSummary(existingUserError))
          throw existingUserError ?? new Error('Kon bestaande auth-user niet ophalen')
        }

        authData = { user: { id: existingUserData.user.id } }
      }

      if (!authData?.user) {
        console.error('clubs/onboard Supabase error creating auth user', errorSummary(authError))
        throw authError ?? new Error('Kon Supabase-auth user niet aanmaken')
      }

      authUserId = authData.user.id

      const { error: gebruikerError } = await admin.from('gebruikers').insert({
        club_id: clubData.id,
        auth_id: authData.user.id,
        email: trimmedEmail,
        naam: trimmedContactpersoon,
        rol: 'beheerder',
      })

      if (gebruikerError) {
        console.error('clubs/onboard Supabase error creating gebruiker', errorSummary(gebruikerError))
        throw gebruikerError
      }

      const emailResponse = await resend.emails.send({
        from: 'noreply@pickmynumbers.eu',
        to: trimmedEmail,
        subject: 'Welcome to RacketComp',
        html: `
          <h2>Welcome to RacketComp</h2>
          <p>Dear ${escapeHtml(trimmedContactpersoon)},</p>
          <p>Your organization <strong>${escapeHtml(trimmedClubNaam)}</strong> has been created, and you are its Admin.</p>
          <p>You can log in at: <a href="https://comp.racketcomp.eu/login">https://comp.racketcomp.eu/login</a></p>
          <p><strong>Temporary password:</strong> ${temporaryPassword}</p>
          <p>We recommend that you change this password straight after you log in.</p>
          <p>Kind regards,<br />The RacketComp team</p>
        `,
      })

      if (emailResponse.error) {
        console.error('clubs/onboard Resend error sending welcome mail', foutCode(emailResponse.error))
        throw new Error(emailResponse.error.message || 'The email could not be sent.')
      }

      return NextResponse.json({
        success: true,
        club_id: clubData.id,
        user_id: authData.user.id,
      })
    } catch (error) {
      if (authUserId) {
        try {
          await admin.auth.admin.deleteUser(authUserId)
        } catch (deleteUserError) {
          console.error('Kon auth user niet terugdraaien:', foutCode(deleteUserError))
        }
      }

      if (clubId) {
        try {
          await admin.from('clubs').delete().eq('id', clubId)
        } catch (deleteClubError) {
          console.error('Kon club niet terugdraaien:', foutCode(deleteClubError))
        }
      }

      console.error('Onboarding fout:', foutCode(error))

      return NextResponse.json({ fout: 'Could not create the organization and its admin.' }, { status: 500 })
    }
  } catch (error) {
    console.error('Onboarding request fout:', foutCode(error))
    return NextResponse.json({ fout: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
