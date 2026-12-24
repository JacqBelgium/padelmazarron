// Tests for POST /api/uitnodigingen/stuur: how the home app's answers become result codes, in particular
// HTTP 409 { error: "speler_wil_geen_uitnodigingen" } (the player stopped invitations).
// Fake Supabase, fake session and a fake fetch to home. No database, no network.
// Run from the comp folder: node scripts/test-uitnodiging-stuur.cjs
const path = require('path'), fs = require('fs'), Module = require('module'), assert = require('assert')
const root = path.resolve(__dirname, '..')
const ts = require(path.join(root, 'node_modules/typescript'))
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'),
  { compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true, jsx: 'react-jsx' } }).outputText, f)
const FAKES = {
  '@supabase/supabase-js': path.join(__dirname, '__fake_supabase__'),
  '@/lib/supabase/server': path.join(__dirname, '__fake_session__'),
  '@/lib/api-auth': path.join(__dirname, '__fake_api_auth__'),
  '@/lib/invallers': path.join(__dirname, '__fake_invallers__'),
}
const laad = Module._resolveFilename
Module._resolveFilename = function (n, ...r) {
  if (FAKES[n]) return FAKES[n]
  return laad.call(this, n.startsWith('@/') ? path.join(root, 'src', n.slice(2)) : n, ...r)
}
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'
process.env.HOME_APP_URL = 'https://home.test'

const W = '11111111-1111-4111-8111-111111111111', CLUB = '22222222-2222-4222-8222-222222222222'
const id = (n) => `33333333-3333-4333-8333-33333333333${n}`
const db = {
  wedstrijden: [{ id: W, club_id: CLUB }],
  spelers: [1, 2, 3, 4].map((n) => ({ id: id(n), club_id: CLUB, voornaam: 'Player', achternaam: String(n), email: `p${n}@example.test` })),
}
function bouwer(tabel) {
  const filters = []
  const b = {
    select() { return b },
    eq(k, v) { filters.push((r) => r[k] === v); return b },
    in(k, v) { filters.push((r) => v.includes(r[k])); return b },
    maybeSingle() { return Promise.resolve({ data: rijen()[0] ?? null, error: null }) },
    then(ok, nee) { return Promise.resolve({ data: rijen(), error: null }).then(ok, nee) },
  }
  const rijen = () => (db[tabel] ?? []).filter((r) => filters.every((f) => f(r)))
  return b
}
const cache = (k, exports) => { require.cache[FAKES[k]] = { id: k, filename: k, loaded: true, exports } }
cache('@supabase/supabase-js', { createClient: () => ({ from: bouwer }) })
cache('@/lib/supabase/server', { createClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'token' } } }) } }) })
cache('@/lib/api-auth', { requireWedstrijdAccess: async () => ({ ok: true }) })
cache('@/lib/invallers', { sportVanWedstrijd: async () => 'padel' })

// Home's answer per email address.
let antwoorden = {}
const verzoeken = []
global.fetch = async (url, init) => {
  const { email } = JSON.parse(init.body)
  verzoeken.push(email)
  const [status, body] = antwoorden[email] ?? [201, { ok: true }]
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
const stil = console.error
console.error = () => {}

const { POST } = require(path.join(root, 'src/app/api/uitnodigingen/stuur/route.ts'))
async function stuur(spelerIds) {
  verzoeken.length = 0
  const req = new Request('https://comp.test/api/uitnodigingen/stuur', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wedstrijd_id: W, speler_ids: spelerIds }),
  })
  const res = await POST(req)
  return { status: res.status, body: await res.json() }
}

const tests = []
const test = (naam, fn) => tests.push([naam, fn])

test('409 speler_wil_geen_uitnodigingen gives its own code and text, not "Already invited."', async () => {
  antwoorden = { 'p1@example.test': [409, { error: 'speler_wil_geen_uitnodigingen' }] }
  const { status, body } = await stuur([id(1)])
  assert.equal(status, 200)
  assert.deepEqual(body.resultaten, [{ speler_id: id(1), naam: 'Player 1', code: 'speler_wil_geen_uitnodigingen', tekst: 'This player does not want invitations.', ok: false }])
  assert.equal(body.verstuurd, 0)
})

test('a refused player counts as not sent and does not stop the rest of a bulk invite', async () => {
  antwoorden = { 'p2@example.test': [409, { error: 'speler_wil_geen_uitnodigingen' }] }
  const { body } = await stuur([id(1), id(2), id(3)])
  assert.deepEqual(body.resultaten.map((r) => [r.code, r.ok]), [['verstuurd', true], ['speler_wil_geen_uitnodigingen', false], ['verstuurd', true]])
  assert.equal(body.verstuurd, 2)
  assert.deepEqual(verzoeken, ['p1@example.test', 'p2@example.test', 'p3@example.test'])
})

test('the other 409 codes keep their meaning, an unknown 409 still falls back to al_uitgenodigd', async () => {
  antwoorden = {
    'p1@example.test': [409, { error: 'invitation_exists' }],
    'p2@example.test': [409, { error: 'already_participant' }],
    'p3@example.test': [409, { error: 'competition_started' }],
    'p4@example.test': [409, { error: 'something_new' }],
  }
  const { body } = await stuur([id(1), id(2), id(3), id(4)])
  assert.deepEqual(body.resultaten.map((r) => r.code), ['al_uitgenodigd', 'al_deelnemer', 'competitie_gestart', 'al_uitgenodigd'])
  assert.ok(body.resultaten.every((r) => r.ok === false))
})

test('the daily limit still stops the following players', async () => {
  antwoorden = { 'p1@example.test': [409, { error: 'speler_wil_geen_uitnodigingen' }], 'p2@example.test': [429, { error: 'limit' }] }
  const { body } = await stuur([id(1), id(2), id(3)])
  assert.deepEqual(body.resultaten.map((r) => r.code), ['speler_wil_geen_uitnodigingen', 'daglimiet', 'niet_verstuurd'])
  assert.deepEqual(verzoeken, ['p1@example.test', 'p2@example.test'])
})

;(async () => {
  let fout = 0
  for (const [naam, fn] of tests) {
    try { await fn(); stil('ok  ', naam) } catch (e) { fout++; stil('FAIL', naam, '\n', e.message) }
  }
  stil(fout ? `${fout} of ${tests.length} tests failed` : `All ${tests.length} tests passed`)
  process.exit(fout ? 1 : 0)
})()
