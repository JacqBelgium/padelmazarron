// Daily court reservation reminders (Vercel Cron, see vercel.json). Auth: Authorization: Bearer CRON_SECRET.
//
//   GET                                   real run: claim, send, record; returns counts only
//   GET ?dry_run=1[&datum=YYYY-MM-DD][&wedstrijd_id=<uuid>][&ook_test=1]
//                                         what would be sent; writes nothing, sends nothing
//   GET ?dry_run=1&stuur_naar_mij=1[...]  as dry run, and sends the real templates ("[TEST] ") to CRON_TEST_EMAIL
//                                         only (max 10); writes nothing
//
// Never logs or returns an e-mail address (the dry run shows masked addresses only).
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { planHerinneringen } from '@/lib/baan-herinneringen'
import { basisUrl } from '@/lib/herinnering-email'
import {
  dryRunOverzicht, laadHerinneringInvoer, logHerinneringFout, resendVerstuurder, testVerzending, voerHerinneringenUit,
} from '@/lib/herinnering-cron'
import { isUuid } from '@/lib/invallers'
import { emailPatroon, adres } from '@/lib/mail-ontvangers'
import { vandaagBrussel } from '@/lib/schema-planning'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'
export const maxDuration = 60

// Stop claiming new mails after this, so a run always finishes and records what it claimed.
const BUDGET_MS = 45_000

function antwoord(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

const fout = (bericht: string, status = 400) => antwoord({ fout: bericht }, status)

function geldigeDatum(waarde: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(waarde)) return false
  const d = new Date(`${waarde}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === waarde
}

export async function GET(request: Request) {
  const geheim = process.env.CRON_SECRET?.trim()
  if (!geheim || request.headers.get('authorization') !== `Bearer ${geheim}`) {
    return antwoord({ error: 'Unauthorized' }, 401)
  }

  const start = Date.now()
  const params = new URL(request.url).searchParams
  const dryRun = params.get('dry_run') === '1'
  const stuurNaarMij = params.get('stuur_naar_mij')
  const datum = params.get('datum')
  const wedstrijdId = params.get('wedstrijd_id')
  const ookTest = params.get('ook_test')

  if (stuurNaarMij !== null && !dryRun) return fout('stuur_naar_mij is only allowed together with dry_run=1.')
  if (!dryRun && Array.from(params.keys()).length > 0) {
    return fout('A real run takes no parameters. Use dry_run=1 for datum, wedstrijd_id and ook_test.')
  }
  if (params.has('dry_run') && !dryRun) return fout('dry_run must be 1.')
  if (datum !== null && !geldigeDatum(datum)) return fout('datum must be a valid date as YYYY-MM-DD.')
  if (wedstrijdId !== null && !isUuid(wedstrijdId)) return fout('wedstrijd_id must be a valid id.')
  if (ookTest !== null && ookTest !== '1') return fout('ook_test must be 1.')
  if (stuurNaarMij !== null && stuurNaarMij !== '1') return fout('stuur_naar_mij must be 1.')

  let testAdres = ''
  if (stuurNaarMij === '1') {
    testAdres = adres(process.env.CRON_TEST_EMAIL)
    if (!emailPatroon.test(testAdres)) return fout('Test send is not configured: set CRON_TEST_EMAIL to a valid address.')
  }
  const apiKey = process.env.RESEND_API_KEY?.trim()
  if (!apiKey && (!dryRun || stuurNaarMij === '1')) {
    console.error('Court reminders: RESEND_API_KEY is not set')
    return fout('Mail is not configured.', 500)
  }

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const nu = new Date().toISOString()
  const vandaag = datum ?? vandaagBrussel()
  const homeUrl = basisUrl(process.env.HOME_APP_URL)
  const appUrl = basisUrl(process.env.NEXT_PUBLIC_APP_URL)

  let invoer
  try {
    invoer = await laadHerinneringInvoer(admin, { vandaag, nu, wedstrijdId: wedstrijdId ?? undefined })
  } catch (e) {
    logHerinneringFout('load', e)
    return fout('Could not load the data.', 500)
  }
  invoer.ook_test = dryRun && ookTest === '1'
  const plan = planHerinneringen(invoer)

  if (dryRun) {
    const overzicht = await dryRunOverzicht(admin, invoer, plan)
    const test = stuurNaarMij === '1'
      ? await testVerzending(admin, plan, { naar: testAdres, verstuur: resendVerstuurder(apiKey!), homeUrl, appUrl })
      : null
    return antwoord({ dry_run: true, datum: vandaag, ook_test: invoer.ook_test, ...overzicht, test_verzending: test })
  }

  const resultaat = await voerHerinneringenUit(admin, invoer, plan, {
    verstuur: resendVerstuurder(apiKey!), homeUrl, appUrl, deadline: start + BUDGET_MS,
  })
  console.log('Court reminders:', JSON.stringify(resultaat))
  return antwoord(resultaat)
}
