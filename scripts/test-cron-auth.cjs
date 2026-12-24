// Tests for the cron secret check (src/lib/cron-auth.ts) and its use in the two cron routes.
// No database, no mail, no network: a refused request must never reach Supabase or Resend.
// Run from the comp folder: node scripts/test-cron-auth.cjs
const path = require('path'), fs = require('fs'), Module = require('module'), assert = require('assert')
const root = path.resolve(__dirname, '..')
const ts = require(path.join(root, 'node_modules/typescript'))
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'),
  { compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true, jsx: 'react-jsx' } }).outputText, f)
const FAKES = {
  '@supabase/supabase-js': path.join(__dirname, '__fake_supabase__'),
  resend: path.join(__dirname, '__fake_resend__'),
}
const laad = Module._resolveFilename
Module._resolveFilename = function (n, ...r) {
  if (FAKES[n]) return FAKES[n]
  return laad.call(this, n.startsWith('@/') ? path.join(root, 'src', n.slice(2)) : n, ...r)
}
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'

// Any use of Supabase or Resend is recorded: a refused request must leave this empty.
const gebruikt = []
const overal = () => new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : overal()), apply: () => overal() })
require.cache[FAKES['@supabase/supabase-js']] = { id: 'f', filename: 'f', loaded: true,
  exports: { createClient: () => { gebruikt.push('supabase'); return overal() } } }
require.cache[FAKES.resend] = { id: 'r', filename: 'r', loaded: true,
  exports: { Resend: function () { gebruikt.push('resend'); return overal() } } }

const logs = []
const stil = console.error
console.error = (...a) => logs.push(a.join(' '))
console.log = (...a) => logs.push(a.join(' '))

const { cronToegestaan } = require(path.join(root, 'src/lib/cron-auth.ts'))
const ping = require(path.join(root, 'src/app/api/cron/ping/route.ts'))
const baan = require(path.join(root, 'src/app/api/cron/baan-herinneringen/route.ts'))

const GEHEIM = 'test-secret-123'
function zet(waarde) { if (waarde === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = waarde }
function verzoek(header, pad = '/api/cron/ping') {
  return new Request(`https://comp.test${pad}`, header === undefined ? {} : { headers: { Authorization: header } })
}

const tests = []
const test = (naam, fn) => tests.push([naam, fn])

test('no secret set: refused, also for "Bearer undefined", and logged without a value', () => {
  zet(undefined)
  logs.length = 0
  assert.equal(cronToegestaan(verzoek('Bearer undefined')), false)
  assert.equal(cronToegestaan(verzoek('Bearer ')), false)
  assert.deepEqual(logs, ['CRON_SECRET is not set; cron request refused.', 'CRON_SECRET is not set; cron request refused.'])
})

test('empty or blank secret: refused', () => {
  for (const w of ['', '   ', '\t']) {
    zet(w)
    assert.equal(cronToegestaan(verzoek('Bearer ')), false)
    assert.equal(cronToegestaan(verzoek('Bearer')), false)
    assert.equal(cronToegestaan(verzoek(`Bearer ${w}`)), false)
  }
})

test('header "Bearer undefined" with a real secret: refused', () => {
  zet(GEHEIM)
  assert.equal(cronToegestaan(verzoek('Bearer undefined')), false)
})

test('wrong secret: refused (also other length, other case, no Bearer prefix)', () => {
  zet(GEHEIM)
  for (const h of ['Bearer wrong', `Bearer ${GEHEIM}x`, `Bearer ${GEHEIM.slice(0, -1)}`, `Bearer ${GEHEIM.toUpperCase()}`, GEHEIM, `Basic ${GEHEIM}`]) {
    assert.equal(cronToegestaan(verzoek(h)), false, h)
  }
})

test('right secret: allowed', () => {
  zet(GEHEIM)
  assert.equal(cronToegestaan(verzoek(`Bearer ${GEHEIM}`)), true)
})

test('right secret with spaces around it in the env value: allowed', () => {
  zet(`  ${GEHEIM}  `)
  assert.equal(cronToegestaan(verzoek(`Bearer ${GEHEIM}`)), true)
  zet(`${GEHEIM}\n`)
  assert.equal(cronToegestaan(verzoek(`Bearer ${GEHEIM}`)), true)
})

test('missing header: refused', () => {
  zet(GEHEIM)
  assert.equal(cronToegestaan(verzoek(undefined)), false)
})

test('the secret never appears in the logs', () => {
  logs.length = 0
  zet(GEHEIM)
  cronToegestaan(verzoek('Bearer wrong'))
  cronToegestaan(verzoek(`Bearer ${GEHEIM}`))
  zet(undefined)
  cronToegestaan(verzoek('Bearer undefined'))
  assert.ok(logs.every((l) => !l.includes(GEHEIM)))
})

test('ping: no secret + "Bearer undefined" gives 401 with the same body and never touches Supabase or Resend', async () => {
  gebruikt.length = 0
  zet(undefined)
  const res = await ping.GET(verzoek('Bearer undefined'))
  assert.equal(res.status, 401)
  assert.deepEqual(await res.json(), { error: 'Unauthorized' })
  zet(GEHEIM)
  for (const h of [undefined, 'Bearer wrong', 'Bearer undefined']) assert.equal((await ping.GET(verzoek(h))).status, 401)
  assert.deepEqual(gebruikt, [])
})

test('baan-herinneringen: refused requests (also dry runs) give 401 with the same body and touch nothing', async () => {
  gebruikt.length = 0
  zet(undefined)
  const res = await baan.GET(verzoek('Bearer undefined', '/api/cron/baan-herinneringen?dry_run=1'))
  assert.equal(res.status, 401)
  assert.deepEqual(await res.json(), { error: 'Unauthorized' })
  assert.equal(res.headers.get('cache-control'), 'no-store')
  zet(GEHEIM)
  assert.equal((await baan.GET(verzoek('Bearer wrong', '/api/cron/baan-herinneringen?dry_run=1'))).status, 401)
  assert.equal((await baan.GET(verzoek(undefined, '/api/cron/baan-herinneringen'))).status, 401)
  assert.deepEqual(gebruikt, [])
})

test('baan-herinneringen: with the right secret the dry_run parameter checks work as before', async () => {
  zet(GEHEIM)
  const h = `Bearer ${GEHEIM}`
  const geval = async (q) => {
    const res = await baan.GET(verzoek(h, `/api/cron/baan-herinneringen${q}`))
    return [res.status, (await res.json()).fout]
  }
  assert.deepEqual(await geval('?stuur_naar_mij=1'), [400, 'stuur_naar_mij is only allowed together with dry_run=1.'])
  assert.deepEqual(await geval('?datum=2026-01-01'), [400, 'A real run takes no parameters. Use dry_run=1 for datum, wedstrijd_id and ook_test.'])
  assert.deepEqual(await geval('?dry_run=2'), [400, 'A real run takes no parameters. Use dry_run=1 for datum, wedstrijd_id and ook_test.'])
  assert.deepEqual(await geval('?dry_run=1&datum=2026-02-30'), [400, 'datum must be a valid date as YYYY-MM-DD.'])
  assert.deepEqual(await geval('?dry_run=1&wedstrijd_id=nope'), [400, 'wedstrijd_id must be a valid id.'])
  assert.deepEqual(await geval('?dry_run=1&ook_test=2'), [400, 'ook_test must be 1.'])
  assert.deepEqual(await geval('?dry_run=1&stuur_naar_mij=2'), [400, 'stuur_naar_mij must be 1.'])
})

;(async () => {
  let fout = 0
  for (const [naam, fn] of tests) {
    try { await fn(); stil('ok  ', naam) } catch (e) { fout++; stil('FAIL', naam, '\n', e.message) }
  }
  stil(fout ? `${fout} of ${tests.length} tests failed` : `All ${tests.length} tests passed`)
  process.exit(fout ? 1 : 0)
})()
