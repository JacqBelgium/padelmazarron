// Tests for moving a waiting-list player into a Concept competition (POST /api/wedstrijden/[id]/wachtlijst/toevoegen),
// the mail to that player, and the free-place counts for the Action needed tiles (lib/wachtlijst.ts).
// Fake Supabase (service role), fake access check and fake Resend. No database, no network.
// Run from the comp folder: node scripts/test-wachtlijst-toevoegen.cjs
const path = require('path'), fs = require('fs'), Module = require('module'), assert = require('assert')
const root = path.resolve(__dirname, '..')
const ts = require(path.join(root, 'node_modules/typescript'))
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'),
  { compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true, jsx: 'react-jsx' } }).outputText, f)
const FAKES = {
  '@supabase/supabase-js': path.join(__dirname, '__fake_supabase__'),
  '@/lib/api-auth': path.join(__dirname, '__fake_api_auth__'),
  '@/lib/supabase/server': path.join(__dirname, '__fake_session__'),
  resend: path.join(__dirname, '__fake_resend__'),
}
const laad = Module._resolveFilename
Module._resolveFilename = function (n, ...r) {
  if (FAKES[n]) return FAKES[n]
  return laad.call(this, n.startsWith('@/') ? path.join(root, 'src', n.slice(2)) : n, ...r)
}
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'
process.env.RESEND_API_KEY = 'fake'
process.env.HOME_APP_URL = 'https://home.test/'

// ── Fake database ─────────────────────────────────────────
const staat = { db: {}, mails: [], mailFout: null, fouten: {}, voor: {}, toegang: { ok: true, userId: 'auth-1', rol: 'beheerder' } }
class Q {
  constructor(t) { this.t = t; this.f = []; this.op = 'select' }
  add(fn) { this.f.push(fn); return this }
  select() { return this }
  eq(k, v) { return this.add(r => r[k] === v) }
  in(k, v) { return this.add(r => v.includes(r[k])) }
  order(k, o) { this.ord = [k, o?.ascending !== false]; return this }
  limit(n) { this.lim = n; return this }
  insert(v) { this.op = 'insert'; this.v = v; return this }
  update(v) { this.op = 'update'; this.v = v; return this }
  delete() { this.op = 'delete'; return this }
  maybeSingle() { this.one = true; return this }
  single() { this.one = true; return this }
  then(ok, nok) { return Promise.resolve().then(() => this.run()).then(ok, nok) }
  run() {
    const t = (staat.db[this.t] ??= [])
    const sleutel = `${this.op}:${this.t}`
    if (staat.fouten[sleutel]) return { data: null, error: staat.fouten[sleutel] }
    staat.voor[sleutel]?.()
    if (this.op === 'insert') {
      const rij = { id: `${this.t}-${t.length + 100}`, ...this.v }
      if (this.t === 'deelnames' && t.some(d => d.wedstrijd_id === rij.wedstrijd_id && d.speler_id === rij.speler_id))
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "deelnames_wedstrijd_id_speler_id_key"' } }
      t.push(rij)
      return { data: this.one ? { id: rij.id } : [{ id: rij.id }], error: null }
    }
    let rijen = t.filter(r => this.f.every(f => f(r)))
    if (this.op === 'update') { rijen.forEach(r => Object.assign(r, this.v)); return { data: rijen.map(r => ({ id: r.id })), error: null } }
    if (this.op === 'delete') { staat.db[this.t] = t.filter(r => !rijen.includes(r)); return { data: rijen.map(r => ({ id: r.id })), error: null } }
    if (this.ord) { const [k, asc] = this.ord; rijen = [...rijen].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1)) }
    if (this.lim) rijen = rijen.slice(0, this.lim)
    return { data: this.one ? (rijen[0] ? { ...rijen[0] } : null) : rijen.map(r => ({ ...r })), error: null }
  }
}
const cache = (k, exports) => { require.cache[FAKES[k]] = { id: k, filename: k, loaded: true, exports } }
cache('@supabase/supabase-js', { createClient: () => ({ from: t => new Q(t) }) })
cache('@/lib/api-auth', { wedstrijdToegang: async () => staat.toegang })
cache('@/lib/supabase/server', { createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) })
cache('resend', { Resend: class { constructor() { this.emails = { send: async (b) => {
  if (staat.mailFout === 'throw') throw new Error('network down')
  if (staat.mailFout) return { data: null, error: staat.mailFout }
  staat.mails.push(b); return { data: { id: 'm' }, error: null }
} } } } })

const logs = []
const stil = console.error
console.error = (...a) => logs.push(a.map(String).join(' '))

const route = require(path.join(root, 'src/app/api/wedstrijden/[id]/wachtlijst/toevoegen/route.ts'))
const { plaatsVrijOverzicht } = require(path.join(root, 'src/lib/wachtlijst.ts'))
const { createClient } = require('@supabase/supabase-js')

const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const W = U(1), C = U(2), INV = U(3), INV2 = U(4)

// Max 4, 3 confirmed and Actief (one more confirmed but Inactief does not count): one free place.
// Wanda is on the waiting list, with an old 'afgemeld' row; Xavi is on the waiting list without a row.
function data({ status = 'Concept', naam = 'Winter league', isDemo = false, max = 4, toestemming = 'v3' } = {}) {
  staat.db = {
    wedstrijden: [{ id: W, naam, status, club_id: C, max_deelnemers: max }],
    clubs: [{ id: C, is_demo: isDemo }],
    spelers: [
      ...[1, 2, 3].map(n => ({ id: `s${n}`, club_id: C, status: 'Actief', email: `p${n}@x.be`, voornaam: `P${n}` })),
      { id: 's4', club_id: C, status: 'Inactief', email: 'p4@x.be', voornaam: 'P4' },
      { id: 'sw', club_id: C, status: 'Actief', email: 'Wanda@x.be ', voornaam: 'Wanda', profiel_id: 'pw' },
      { id: 'sx', club_id: C, status: 'Actief', email: 'xavi@x.be', voornaam: 'Xavi', profiel_id: 'px' },
    ],
    deelnames: [
      ...[1, 2, 3, 4].map(n => ({ id: `d${n}`, wedstrijd_id: W, speler_id: `s${n}`, uitnodiging_status: 'bevestigd', bevestigd_op: '2026-12-01T10:00:00Z' })),
      { id: 'dw', wedstrijd_id: W, speler_id: 'sw', uitnodiging_status: 'afgemeld', bevestigd_op: '2026-12-02T10:00:00Z' },
    ],
    uitnodigingen: [
      { id: INV, wedstrijd_id: W, speler_id: 'sw', status: 'wachtlijst', email: 'wanda@x.be' },
      { id: INV2, wedstrijd_id: W, speler_id: 'sx', status: 'wachtlijst', email: 'xavi@x.be' },
    ],
    toestemmingen: [
      { profiel_id: 'pw', doel: 'competitie_communicatie', gegeven: true, tekstversie: 'v2', tijdstip: '2026-01-01T00:00:00Z', club_id: null },
      ...(toestemming ? [{ profiel_id: 'pw', doel: 'competitie_communicatie', gegeven: true, tekstversie: toestemming, tijdstip: '2026-12-20T00:00:00Z', club_id: null }] : []),
      { profiel_id: 'pw', doel: 'competitie_uitnodigingen', gegeven: true, tekstversie: 'v3', tijdstip: '2026-12-21T00:00:00Z', club_id: null },
      { profiel_id: 'px', doel: 'competitie_communicatie', gegeven: true, tekstversie: 'v3', tijdstip: '2026-12-20T00:00:00Z', club_id: null },
    ],
  }
  staat.mails = []; staat.mailFout = null; staat.fouten = {}; staat.voor = {}
  staat.toegang = { ok: true, userId: 'auth-1', rol: 'beheerder' }
}
async function voegToe(uitnodiging_id = INV) {
  const req = new Request(`https://comp.test/api/wedstrijden/${W}/wachtlijst/toevoegen`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uitnodiging_id }),
  })
  const res = await route.POST(req, { params: { id: W } })
  return { status: res.status, body: await res.json() }
}
const deelname = sid => staat.db.deelnames.filter(d => d.speler_id === sid)
const uitn = id => staat.db.uitnodigingen.find(u => u.id === id)
const ongewijzigd = () => {
  assert.equal(deelname('sw').length, 1)
  assert.equal(deelname('sw')[0].uitnodiging_status, 'afgemeld')
  assert.equal(deelname('sw')[0].bevestigd_op, '2026-12-02T10:00:00Z')
  assert.equal(uitn(INV).status, 'wachtlijst')
  assert.equal(staat.mails.length, 0)
}

const tests = []
const test = (naam, fn) => tests.push([naam, fn])

test('success: the old afgemeld row becomes bevestigd (no second row), the invitation geaccepteerd, one mail', async () => {
  data()
  const r = await voegToe()
  assert.deepEqual([r.status, r.body], [200, { ok: true, al_deelnemer: false, mail: 'verstuurd' }])
  assert.equal(deelname('sw').length, 1)
  assert.equal(deelname('sw')[0].uitnodiging_status, 'bevestigd')
  assert.equal(uitn(INV).status, 'geaccepteerd')
  assert.equal(uitn(INV2).status, 'wachtlijst')
  assert.equal(staat.mails.length, 1)
  const [m] = staat.mails
  assert.equal(m.to, 'wanda@x.be')
  assert.equal(m.subject, 'You are now a participant of Winter league')
  assert.equal(m.from, 'noreply@pickmynumbers.eu')
  assert.ok(m.html.includes('Hi Wanda,'))
  assert.ok(m.html.includes('href="https://home.test/profiel"'))
  assert.ok(!m.html.includes('@'), 'no contact data in the mail')
})

test('success without an earlier row: a new bevestigd row', async () => {
  data()
  const r = await voegToe(INV2)
  assert.equal(r.status, 200)
  assert.deepEqual(deelname('sx').map(d => d.uitnodiging_status), ['bevestigd'])
  assert.equal(uitn(INV2).status, 'geaccepteerd')
})

test('no free place: 409, nothing changed', async () => {
  data({ max: 3 })
  const r = await voegToe()
  assert.deepEqual([r.status, r.body.fout], [409, 'The competition is full. Remove a participant first.'])
  ongewijzigd()
})

test('not Concept: 409, nothing changed', async () => {
  data({ status: 'Actief' })
  const r = await voegToe()
  assert.deepEqual([r.status, r.body.fout], [409, 'Players can only be added before the competition starts.'])
  ongewijzigd()
})

test('not on the waiting list (or another competition, or unknown): refused, nothing changed', async () => {
  data()
  uitn(INV).status = 'uitgenodigd'
  assert.deepEqual([(await voegToe()).status, (await voegToe()).body.fout], [409, 'This player is no longer on the waiting list.'])
  data()
  uitn(INV).wedstrijd_id = U(99)
  assert.equal((await voegToe()).status, 404)
  assert.equal((await voegToe(U(98))).status, 404)
  assert.equal((await voegToe('nope')).status, 400)
  data()
  staat.db.spelers.find(s => s.id === 'sw').status = 'Inactief'
  assert.deepEqual([(await voegToe()).status, (await voegToe()).body.fout], [409, 'This player is not active in your organization.'])
  data()
  staat.db.spelers.find(s => s.id === 'sw').club_id = U(77)
  assert.equal((await voegToe()).status, 404)
  ongewijzigd()
})

test('no current v3 consent (older version, withdrawn, or no profile): refused with the Withdraw advice', async () => {
  const advies = 'This player has not accepted the current terms. Use Withdraw and invite the player again, so they can accept them.'
  for (const opzet of [
    () => data({ toestemming: null }), // newest competitie_communicatie row is v2
    () => { data(); staat.db.toestemmingen.push({ profiel_id: 'pw', doel: 'competitie_communicatie', gegeven: false, tekstversie: 'v3', tijdstip: '2026-12-22T00:00:00Z', club_id: null }) },
    () => { data(); delete staat.db.spelers.find(s => s.id === 'sw').profiel_id },
  ]) {
    opzet()
    const r = await voegToe()
    assert.deepEqual([r.status, r.body.fout], [409, advies])
    ongewijzigd()
  }
})

test('demo club or a demo/test name: refused, nothing changed; no access: refused', async () => {
  for (const opties of [{ isDemo: true }, { naam: 'TEST league' }, { naam: ' demo winter' }]) {
    data(opties)
    const r = await voegToe()
    assert.deepEqual([r.status, r.body.fout], [409, 'Players cannot be added to a demo or test competition.'])
    ongewijzigd()
  }
  data()
  staat.toegang = { ok: false, reden: 'demo' }
  assert.deepEqual([(await voegToe()).status, (await voegToe()).body.fout], [403, 'Not allowed in demo mode.'])
  staat.toegang = { ok: false, reden: 'andere_club' }
  assert.equal((await voegToe()).status, 403)
  ongewijzigd()
})

test('a double call is safe: the second answers ok without a change or a second mail', async () => {
  data()
  await voegToe()
  const tweede = await voegToe()
  assert.deepEqual([tweede.status, tweede.body], [200, { ok: true, al_deelnemer: true, mail: 'niet_nodig' }])
  assert.equal(deelname('sw').length, 1)
  assert.equal(staat.mails.length, 1)
})

test('two clicks at the same moment for the same invitation: only one claims it', async () => {
  data()
  // Another request claims the invitation between the checks and this request's claim.
  staat.voor['update:uitnodigingen'] = () => { delete staat.voor['update:uitnodigingen']; uitn(INV).status = 'geaccepteerd' }
  const r = await voegToe()
  assert.deepEqual([r.status, r.body.fout], [409, 'This player is no longer on the waiting list.'])
  assert.equal(deelname('sw')[0].uitnodiging_status, 'afgemeld')
  assert.equal(staat.mails.length, 0)
})

test('race: over the maximum after the change, both changes are undone (existing row and new row)', async () => {
  data()
  // Another player is added at the same moment, after this request's checks.
  staat.voor['update:deelnames'] = () => {
    delete staat.voor['update:deelnames']
    staat.db.deelnames.push({ id: 'dz', wedstrijd_id: W, speler_id: 's1b', uitnodiging_status: 'bevestigd' })
    staat.db.spelers.push({ id: 's1b', club_id: C, status: 'Actief' })
  }
  const r = await voegToe()
  assert.deepEqual([r.status, r.body.fout], [409, 'The competition just became full, so the player was not added.'])
  ongewijzigd()
  data()
  staat.voor['insert:deelnames'] = () => {
    delete staat.voor['insert:deelnames']
    staat.db.deelnames.push({ id: 'dz', wedstrijd_id: W, speler_id: 's1b', uitnodiging_status: 'bevestigd' })
    staat.db.spelers.push({ id: 's1b', club_id: C, status: 'Actief' })
  }
  const r2 = await voegToe(INV2)
  assert.equal(r2.status, 409)
  assert.equal(deelname('sx').length, 0)
  assert.equal(uitn(INV2).status, 'wachtlijst')
})

test('a database error while adding: the invitation goes back to the waiting list', async () => {
  data()
  staat.fouten['update:deelnames'] = { code: '08006', message: 'connection failure' }
  logs.length = 0
  const r = await voegToe()
  assert.deepEqual([r.status, r.body.fout], [500, 'Could not add the player. Please try again.'])
  assert.equal(uitn(INV).status, 'wachtlijst')
  assert.ok(logs.includes('Waiting list: participation update failed: 08006 connection failure'))
})

test('a mail failure still adds the player; only the code is logged', async () => {
  for (const fout of [{ name: 'validation_error', message: 'Invalid `to`: wanda@x.be' }, 'throw']) {
    data()
    staat.mailFout = fout
    logs.length = 0
    const r = await voegToe()
    assert.deepEqual([r.status, r.body], [200, { ok: true, al_deelnemer: false, mail: 'niet_verstuurd' }])
    assert.equal(deelname('sw')[0].uitnodiging_status, 'bevestigd')
    assert.equal(uitn(INV).status, 'geaccepteerd')
    assert.ok(logs.every(l => !l.includes('@')), 'no address in the logs')
    assert.ok(logs.some(l => l.startsWith('Waiting list: mail failed:')))
  }
})

test('free places for the Action needed tiles: Concept, not demo/test, a free place, waiting list once per address', async () => {
  data()
  staat.db.uitnodigingen.push({ id: 'u9', wedstrijd_id: W, status: 'wachtlijst', email: ' XAVI@x.be' }) // the same address again
  const rij = (extra = {}) => ({ id: W, naam: 'Winter league', status: 'Concept', club_id: C, max_deelnemers: 4, ...extra })
  const admin = createClient()
  assert.deepEqual(await plaatsVrijOverzicht(admin, [rij()]), { [W]: { naam: 'Winter league', vrij: 1, wachtlijst: 2 } })
  assert.deepEqual(await plaatsVrijOverzicht(admin, [rij({ max_deelnemers: 3 })]), {}) // full (the Inactief player does not count)
  assert.deepEqual(await plaatsVrijOverzicht(admin, [rij({ status: 'Actief' })]), {})
  assert.deepEqual(await plaatsVrijOverzicht(admin, [rij({ naam: 'Test league' })]), {})
  staat.db.clubs[0].is_demo = true
  assert.deepEqual(await plaatsVrijOverzicht(admin, [rij()]), {})
  staat.db.clubs[0].is_demo = false
  staat.db.uitnodigingen.forEach(u => { u.status = 'ingetrokken' })
  assert.deepEqual(await plaatsVrijOverzicht(admin, [rij()]), {}) // no waiting list
})

;(async () => {
  let fout = 0
  for (const [naam, fn] of tests) {
    try { await fn(); stil('ok  ', naam) } catch (e) { fout++; stil('FAIL', naam, '\n', e.stack.split('\n').slice(0, 3).join('\n')) }
  }
  stil(fout ? `${fout} of ${tests.length} tests failed` : `All ${tests.length} tests passed`)
  process.exit(fout ? 1 : 0)
})()
