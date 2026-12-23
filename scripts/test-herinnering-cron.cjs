// Tests for /api/cron/baan-herinneringen with a fake Supabase and a fake Resend. No database, no mail.
// Run from the comp folder: node scripts/test-herinnering-cron.cjs
// TypeScript is transpiled on the fly with the project's own typescript package; '@/...' resolves to src/.
const path = require('path'), fs = require('fs'), Module = require('module'), assert = require('assert')
const root = path.resolve(__dirname, '..')
const ts = require(path.join(root, 'node_modules/typescript'))
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'),
  { compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true } }).outputText, f)
const FAKES = { '@supabase/supabase-js': path.join(__dirname, '__fake_supabase__'), resend: path.join(__dirname, '__fake_resend__') }
const laad = Module._resolveFilename
Module._resolveFilename = function (n, ...r) {
  if (FAKES[n]) return FAKES[n]
  return laad.call(this, n.startsWith('@/') ? path.join(root, 'src', n.slice(2)) : n, ...r)
}

// ── Fake Supabase ─────────────────────────────────────────
let db = null // { tabel: rows[] }
let hooks = {} // { 'upsert:baan_herinneringen': fn, 'update:baan_herinneringen': fn } run before the write
const schrijfacties = [] // every write, to prove dry runs write nothing

function bouwer(tabel) {
  const filters = []
  let actie = 'select', waarde = null, opties = {}, enkel = false
  const rijen = () => db[tabel] ?? (db[tabel] = [])
  const past = (r) => filters.every((f) => f(r))
  const b = {
    select() { return b },
    eq(k, v) { filters.push((r) => r[k] === v); return b },
    in(k, v) { filters.push((r) => v.includes(r[k])); return b },
    gte(k, v) { filters.push((r) => r[k] >= v); return b },
    lte(k, v) { filters.push((r) => r[k] <= v); return b },
    maybeSingle() { enkel = true; return b },
    upsert(v, o) { actie = 'upsert'; waarde = v; opties = o; return b },
    update(v) { actie = 'update'; waarde = v; return b },
    then(ok, nok) { return Promise.resolve().then(uitvoeren).then(ok, nok) },
  }
  function uitvoeren() {
    if (actie === 'select') {
      const data = rijen().filter(past).map((r) => ({ ...r }))
      return { data: enkel ? data[0] ?? null : data, error: null }
    }
    hooks[`${actie}:${tabel}`]?.()
    schrijfacties.push(`${actie}:${tabel}`)
    if (actie === 'upsert') {
      const sleutels = opties.onConflict.split(',')
      if (rijen().some((r) => sleutels.every((k) => r[k] === waarde[k]))) return { data: [], error: null }
      const rij = { id: rijen().length + 1, ...waarde }
      rijen().push(rij)
      return { data: [{ id: rij.id }], error: null }
    }
    const geraakt = rijen().filter(past)
    for (const r of geraakt) Object.assign(r, waarde)
    return { data: geraakt.map((r) => ({ id: r.id })), error: null }
  }
  return b
}
require.cache[FAKES['@supabase/supabase-js']] = { id: 'fake', filename: 'fake', loaded: true,
  exports: { createClient: () => ({ from: bouwer }) } }

// ── Fake Resend ───────────────────────────────────────────
let verzonden = [] // { to, subject }
let resendAntwoord = () => ({ error: null })
require.cache[FAKES.resend] = { id: 'fake', filename: 'fake', loaded: true, exports: {
  Resend: class { constructor() { this.emails = { send: async (b) => { const r = resendAntwoord(b); if (!r.error) verzonden.push({ to: b.to, subject: b.subject }); return { data: r.error ? null : { id: 'x' }, ...r } } } } },
} }

const { GET } = require(path.join(root, 'src/app/api/cron/baan-herinneringen/route.ts'))
const { vandaagBrussel } = require(path.join(root, 'src/lib/schema-planning.ts'))

// ── Fixture ───────────────────────────────────────────────
const W = '11111111-1111-4111-8111-111111111111'
const VANDAAG = vandaagBrussel()
const dag = (n) => { const [j, m, d] = VANDAAG.split('-').map(Number); return new Date(Date.UTC(j, m - 1, d + n)).toISOString().slice(0, 10) }
const minutenGeleden = (n) => new Date(Date.now() - n * 60000).toISOString()

// One competition, round 3 ends in 2 days (captain and Initiator window), two open matches.
function nieuweDb({ over = 2, organisator = 'u1', herinneringen = [] } = {}) {
  const sp = (n) => ({ id: 's' + n, voornaam: 'P' + n, achternaam: 'Test', email: `s${n}@spelers.be`, profiel_id: 'prof' + n })
  const set = (g) => ({ set_nummer: 1, team1_speler1_id: 's1', team1_speler2_id: 's2', team2_speler1_id: 's3', team2_speler2_id: 's4', games_team1: null, games_team2: null, groep_id: g })
  db = {
    wedstrijden: [{ id: W, naam: 'Winter Cup', status: 'Actief', club_id: 'c1', organisator_id: organisator }],
    clubs: [{ id: 'c1', is_demo: false }],
    rondes: [{ id: 'r1', wedstrijd_id: W, ronde_nummer: 3, status: 'Open', start_datum: dag(over - 6), eind_datum: dag(over) }],
    groepen: [1, 2].map((n) => ({ id: 'g' + n, ronde_id: 'r1', baan_nummer: n, status: 'gepland', captain_speler_id: 's' + n, sets: [set('g' + n)], groep_spelers: [] })),
    spelers: [1, 2, 3, 4].map(sp),
    baanreserveringen: [],
    baan_herinneringen: herinneringen.map((h, i) => ({ id: i + 1, wedstrijd_id: W, ronde_nummer: 3, ronde_id: 'r1', status: 'mislukt', pogingen: 1, geclaimd_op: minutenGeleden(60), reden: null, verstuurd_op: null, ...h })),
    gebruikers_platform: [{ id: 'u1', email: 'initiator@club.be', voornaam: 'Ina', achternaam: 'Tiator' }],
    gebruikers: [{ email: 'admin@club.be', naam: 'Club Admin', club_id: 'c1', rol: 'beheerder', is_demo: false }],
  }
  hooks = {}
  verzonden = []
  resendAntwoord = () => ({ error: null })
  schrijfacties.length = 0
}
const rij = (match, type) => db.baan_herinneringen.find((r) => r.match_nummer === match && r.type === type)

// ── Calling the route ─────────────────────────────────────
const logs = []
for (const k of ['log', 'error', 'warn']) console[k] = (...a) => logs.push(a.map(String).join(' '))
process.env.CRON_SECRET = 'geheim'
process.env.RESEND_API_KEY = 're_test'
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'
process.env.HOME_APP_URL = 'https://home.example'
process.env.NEXT_PUBLIC_APP_URL = 'https://comp.example'
process.env.CRON_TEST_EMAIL = 'tester@example.org'

async function roep(query = '', auth = 'Bearer geheim') {
  const headers = auth ? { authorization: auth } : {}
  const res = await GET(new Request(`https://comp.example/api/cron/baan-herinneringen${query}`, { headers }))
  const tekst = await res.text()
  return { status: res.status, cache: res.headers.get('cache-control'), tekst, body: JSON.parse(tekst) }
}

const tests = {
  async 'auth: wrong, missing or unset secret gives 401'() {
    nieuweDb()
    assert.equal((await roep('', 'Bearer fout')).status, 401)
    assert.equal((await roep('', null)).status, 401)
    const oud = process.env.CRON_SECRET
    delete process.env.CRON_SECRET
    assert.equal((await roep('', 'Bearer undefined')).status, 401)
    process.env.CRON_SECRET = oud
    assert.equal(verzonden.length, 0)
    assert.equal(schrijfacties.length, 0)
  },
  async 'invalid parameters give 400'() {
    nieuweDb()
    for (const q of ['?dry_run=1&datum=2027-02-30', '?dry_run=1&datum=27-01-01', '?dry_run=1&wedstrijd_id=abc', '?dry_run=1&ook_test=ja', '?datum=2027-01-01', '?dry_run=0']) {
      const r = await roep(q)
      assert.equal(r.status, 400, q)
      assert.ok(r.body.fout, q)
    }
    assert.equal(schrijfacties.length + verzonden.length, 0)
  },
  async 'stuur_naar_mij without dry_run=1 gives 400'() {
    nieuweDb()
    const r = await roep('?stuur_naar_mij=1')
    assert.equal(r.status, 400)
    assert.match(r.body.fout, /only allowed together with dry_run=1/)
    assert.equal(schrijfacties.length + verzonden.length, 0)
  },
  async 'stuur_naar_mij without CRON_TEST_EMAIL gives 400'() {
    nieuweDb()
    const oud = process.env.CRON_TEST_EMAIL
    delete process.env.CRON_TEST_EMAIL
    const r = await roep('?dry_run=1&stuur_naar_mij=1')
    process.env.CRON_TEST_EMAIL = oud
    assert.equal(r.status, 400)
    assert.match(r.body.fout, /CRON_TEST_EMAIL/)
    assert.equal(verzonden.length, 0)
  },
  async 'dry run: lists the plan with masked addresses, writes and sends nothing'() {
    nieuweDb()
    const r = await roep(`?dry_run=1&datum=${VANDAAG}&wedstrijd_id=${W}`)
    assert.equal(r.status, 200)
    assert.equal(r.cache, 'no-store')
    assert.equal(r.body.dry_run, true)
    assert.equal(r.body.mails.length, 3) // two captain mails, one summary
    const c = r.body.mails[0]
    assert.deepEqual(Object.keys(c).sort(), ['al_verstuurd', 'competitie', 'heeft_email', 'heeft_profiel', 'ontvanger_rol', 'ontvangers', 'poging', 'rondes', 'type', 'wedstrijd_id'])
    assert.deepEqual(c.ontvangers, [{ naam: 'P1 Test', adres: 's***@spelers.be' }])
    const s = r.body.mails.find((m) => m.type === 'initiator_2d')
    assert.equal(s.ontvanger_rol, 'initiator')
    assert.deepEqual(s.ontvangers, [{ naam: 'Ina Tiator', adres: 'i***@club.be' }])
    assert.deepEqual(s.rondes[0].match_nummers, [1, 2])
    assert.equal(r.body.test_verzending, null)
    assert.equal(schrijfacties.length, 0)
    assert.equal(verzonden.length, 0)
    assert.ok(!/s1@|initiator@/.test(r.tekst))
  },
  async 'dry run with an earlier datum: round not in the window yet'() {
    nieuweDb()
    const r = await roep(`?dry_run=1&datum=${dag(-10)}`)
    assert.equal(r.body.mails.length, 0)
  },
  async 'test send: only to the test address, "[TEST] ", writes nothing, max 10'() {
    nieuweDb()
    for (let n = 3; n <= 14; n++) db.groepen.push({ ...db.groepen[0], id: 'g' + n, baan_nummer: n })
    const r = await roep('?dry_run=1&stuur_naar_mij=1')
    assert.equal(r.status, 200)
    assert.equal(verzonden.length, 10)
    assert.ok(verzonden.every((v) => v.to === 'tester@example.org' && v.subject.startsWith('[TEST] ')))
    assert.deepEqual(r.body.test_verzending, { verstuurd: 10, mislukt: 0, niet_verstuurd: 5 }) // 14 captain + 1 summary
    assert.equal(schrijfacties.length, 0)
    assert.ok(!r.tekst.includes('tester@'))
  },
  async 'real run: claims, sends, records; a second run sends nothing'() {
    nieuweDb()
    const r = await roep()
    assert.equal(r.status, 200)
    assert.equal(r.cache, 'no-store')
    assert.deepEqual(r.body.gepland, { captain_4d: 2, initiator_2d: 1 })
    assert.deepEqual(r.body.verstuurd, { captain_4d: 2, initiator_2d: 1 })
    assert.deepEqual(verzonden.map((v) => v.to).sort(), ['initiator@club.be', 's1@spelers.be', 's2@spelers.be'])
    for (const t of ['captain_4d', 'initiator_2d']) for (const m of [1, 2]) {
      assert.equal(rij(m, t).status, 'verstuurd')
      assert.ok(rij(m, t).verstuurd_op)
    }
    assert.equal(rij(1, 'initiator_2d').ontvanger_rol, 'initiator')
    assert.ok(!r.tekst.includes('@'))

    verzonden = []
    const tweede = await roep()
    assert.equal(verzonden.length, 0)
    assert.deepEqual(tweede.body.gepland, { captain_4d: 0, initiator_2d: 0 })
    assert.equal(tweede.body.overgeslagen.al_verstuurd, 4)
  },
  async 'race: another run claims the new row first, this run does not send it'() {
    nieuweDb({ over: 4 }) // captain mails only
    hooks['upsert:baan_herinneringen'] = () => {
      hooks = {}
      db.baan_herinneringen.push({ id: 99, wedstrijd_id: W, ronde_nummer: 3, match_nummer: 1, type: 'captain_4d', status: 'bezig', pogingen: 1, geclaimd_op: new Date().toISOString() })
    }
    const r = await roep()
    assert.deepEqual(r.body.niet_geclaimd, { captain_4d: 1, initiator_2d: 0 })
    assert.deepEqual(verzonden.map((v) => v.to), ['s2@spelers.be'])
    assert.equal(rij(1, 'captain_4d').status, 'bezig') // still the other run's
    assert.equal(rij(1, 'captain_4d').id, 99)
  },
  async 'race: a stale bezig row reclaimed by another run in between is not sent'() {
    nieuweDb({ over: 4, herinneringen: [{ match_nummer: 1, type: 'captain_4d', status: 'bezig', pogingen: 1, geclaimd_op: minutenGeleden(45) }] })
    hooks['update:baan_herinneringen'] = () => {
      hooks = {}
      Object.assign(rij(1, 'captain_4d'), { pogingen: 2, geclaimd_op: new Date().toISOString() })
    }
    const r = await roep()
    assert.equal(r.body.niet_geclaimd.captain_4d, 1)
    assert.deepEqual(verzonden.map((v) => v.to), ['s2@spelers.be'])
    assert.equal(rij(1, 'captain_4d').status, 'bezig')
  },
  async 'Resend failure marks the row mislukt, without the address in logs'() {
    nieuweDb({ over: 4 })
    logs.length = 0
    resendAntwoord = (b) => (b.to === 's1@spelers.be' ? { error: { name: 'validation_error', message: 'Invalid `to` s1@spelers.be' } } : { error: null })
    const r = await roep()
    assert.deepEqual(r.body.mislukt, { captain_4d: 1, initiator_2d: 0 })
    assert.equal(rij(1, 'captain_4d').status, 'mislukt')
    assert.equal(rij(1, 'captain_4d').reden, 'validation_error')
    assert.equal(rij(1, 'captain_4d').verstuurd_op, null)
    assert.equal(rij(2, 'captain_4d').status, 'verstuurd')
    assert.ok(logs.length > 0 && logs.every((l) => !l.includes('@')), logs.join('\n'))
  },
  async 'Resend rate limit: one retry, then sent'() {
    nieuweDb({ over: 4 })
    let eerste = true
    resendAntwoord = () => (eerste ? ((eerste = false), { error: { name: 'rate_limit_exceeded', message: 'slow down' } }) : { error: null })
    const r = await roep()
    assert.deepEqual(r.body.verstuurd, { captain_4d: 2, initiator_2d: 0 })
  },
  async 'retry: a mislukt row (pogingen 1) is sent again and gets pogingen 2'() {
    nieuweDb({ over: 4, herinneringen: [{ match_nummer: 1, type: 'captain_4d', status: 'mislukt', pogingen: 1, reden: 'validation_error' }] })
    const r = await roep()
    assert.equal(r.body.verstuurd.captain_4d, 2)
    assert.equal(rij(1, 'captain_4d').status, 'verstuurd')
    assert.equal(rij(1, 'captain_4d').pogingen, 2)
    assert.equal(rij(1, 'captain_4d').reden, null)
  },
  async 'retry limit: mislukt with pogingen 3 is not sent again'() {
    nieuweDb({ over: 4, herinneringen: [{ match_nummer: 1, type: 'captain_4d', status: 'mislukt', pogingen: 3 }] })
    const r = await roep()
    assert.equal(r.body.overgeslagen.max_pogingen, 1)
    assert.deepEqual(verzonden.map((v) => v.to), ['s2@spelers.be'])
  },
  async 'no valid recipient for the summary: rows saved as overgeslagen geen_ontvanger'() {
    nieuweDb({ organisator: null })
    db.gebruikers = [] // no club admins either
    const r = await roep()
    assert.equal(r.body.overgeslagen.geen_ontvanger, 1)
    for (const m of [1, 2]) {
      assert.equal(rij(m, 'initiator_2d').status, 'overgeslagen')
      assert.equal(rij(m, 'initiator_2d').reden, 'geen_ontvanger')
      assert.equal(rij(m, 'initiator_2d').ontvanger_rol, 'beheerder')
    }
    assert.equal(verzonden.length, 2) // the two captain mails
  },
  async 'captain without an address: saved as overgeslagen geen_email, not sent'() {
    nieuweDb({ over: 4 })
    db.spelers[0].email = ''
    const r = await roep()
    assert.equal(r.body.overgeslagen.geen_email, 1)
    assert.equal(rij(1, 'captain_4d').status, 'overgeslagen')
    assert.equal(rij(1, 'captain_4d').reden, 'geen_email')
    assert.deepEqual(verzonden.map((v) => v.to), ['s2@spelers.be'])
  },
  async 'regenerated schedule: new groep ids with the same numbers are not reminded again'() {
    nieuweDb()
    await roep()
    db.groepen = db.groepen.map((g) => ({ ...g, id: 'nieuw-' + g.id, sets: g.sets.map((s) => ({ ...s, groep_id: 'nieuw-' + g.id })) }))
    verzonden = []
    const r = await roep()
    assert.equal(verzonden.length, 0)
    assert.equal(r.body.overgeslagen.al_verstuurd, 4)
  },
  async 'demo club: nothing planned or written on a real run'() {
    nieuweDb()
    db.clubs[0].is_demo = true
    const r = await roep()
    assert.equal(r.body.overgeslagen.demo, 1)
    assert.equal(verzonden.length + db.baan_herinneringen.length, 0)
  },
}

;(async () => {
  let fouten = 0
  for (const [naam, test] of Object.entries(tests)) {
    try { await test(); process.stdout.write(`ok   ${naam}\n`) }
    catch (e) { fouten++; process.stdout.write(`FAIL ${naam}\n     ${e.message}\n`) }
  }
  process.stdout.write(fouten ? `${fouten} failed\n` : 'All tests passed\n')
  process.exit(fouten ? 1 : 0)
})()
