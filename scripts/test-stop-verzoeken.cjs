// Tests for the players who asked to leave an Actief competition (lib/stop-verzoeken.ts): the remaining-matches
// helper, the per-competition list, the Action needed counts and the two read routes.
// Fake Supabase (service role) and a fake access check. No database, no network.
// Run from the comp folder: node scripts/test-stop-verzoeken.cjs
const path = require('path'), fs = require('fs'), Module = require('module'), assert = require('assert')
const root = path.resolve(__dirname, '..')
const ts = require(path.join(root, 'node_modules/typescript'))
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'),
  { compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true, jsx: 'react-jsx' } }).outputText, f)
const FAKES = {
  '@supabase/supabase-js': path.join(__dirname, '__fake_supabase__'),
  '@/lib/api-auth': path.join(__dirname, '__fake_api_auth__'),
  '@/lib/supabase/server': path.join(__dirname, '__fake_session__'),
}
const laad = Module._resolveFilename
Module._resolveFilename = function (n, ...r) {
  if (FAKES[n]) return FAKES[n]
  return laad.call(this, n.startsWith('@/') ? path.join(root, 'src', n.slice(2)) : n, ...r)
}
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'

const staat = { db: {}, fouten: {}, toegang: { ok: true, userId: 'auth-1', rol: 'beheerder' } }
class Q {
  constructor(t) { this.t = t; this.f = [] }
  add(fn) { this.f.push(fn); return this }
  select() { return this }
  eq(k, v) { return this.add(r => r[k] === v) }
  in(k, v) { return this.add(r => v.includes(r[k])) }
  order(k, o) { this.ord = [k, o?.ascending !== false]; return this }
  maybeSingle() { this.one = true; return this }
  then(ok, nok) { return Promise.resolve().then(() => this.run()).then(ok, nok) }
  run() {
    if (staat.fouten[this.t]) return { data: null, error: staat.fouten[this.t] }
    let rijen = (staat.db[this.t] ?? []).filter(r => this.f.every(f => f(r)))
    if (this.ord) { const [k, asc] = this.ord; rijen = [...rijen].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1)) }
    return { data: this.one ? (rijen[0] ? { ...rijen[0] } : null) : rijen.map(r => ({ ...r })), error: null }
  }
}
const cache = (k, exports) => { require.cache[FAKES[k]] = { id: k, filename: k, loaded: true, exports } }
const client = { from: t => new Q(t) }
cache('@supabase/supabase-js', { createClient: () => client })
cache('@/lib/api-auth', { wedstrijdToegang: async () => staat.toegang })
cache('@/lib/supabase/server', { createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) })

const logs = []
const stil = console.error
console.error = (...a) => logs.push(a.map(String).join(' '))

const { resterendeMatches, stopSpelers, stopActieOverzicht } = require(path.join(root, 'src/lib/stop-verzoeken.ts'))
const competitieRoute = require(path.join(root, 'src/app/api/wedstrijden/[id]/stop-verzoeken/route.ts'))

const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const W = U(1), C = U(2), R1 = U(11), R2 = U(12), R3 = U(13), R4 = U(14)
const REDEN = 'Moving abroad'

// Ann (s1) asked to leave; Bob (s2) stopped (handled). Rounds: R1 closed, R2 open, R4 complete (Volledig), R3 planned.
// Ann's matches: g1 closed round; g2 open, captain -> remaining; g3 a substitute for Ann; g4 Ann marked absent;
// g5 result entered; g6 an outcome without games; g7 planned round -> remaining; g8 Ann only as a substitute;
// g9 one score stored; g10 complete round, still without a result -> remaining.
// Bob's matches: g7 (planned round) and g11 (open round, no result).
function data({ naam = 'Winter', status = 'Actief', isDemo = false } = {}) {
  const gs = (groep_id, speler_id, extra = {}) => ({ groep_id, speler_id, is_invaller: false, afwezig: false, vervangt_speler_id: null, ...extra })
  staat.db = {
    wedstrijden: [{ id: W, naam, status, club_id: C }],
    clubs: [{ id: C, is_demo: isDemo }],
    rondes: [
      { id: R1, wedstrijd_id: W, ronde_nummer: 1, status: 'Afgesloten' },
      { id: R2, wedstrijd_id: W, ronde_nummer: 2, status: 'Open' },
      { id: R4, wedstrijd_id: W, ronde_nummer: 3, status: 'Volledig' },
      { id: R3, wedstrijd_id: W, ronde_nummer: 4, status: 'Gepland' },
    ],
    groepen: [
      { id: 'g1', ronde_id: R1, baan_nummer: 1, status: null, captain_speler_id: null },
      { id: 'g2', ronde_id: R2, baan_nummer: 2, status: 'gepland', captain_speler_id: 's1' },
      { id: 'g3', ronde_id: R2, baan_nummer: 3, status: null, captain_speler_id: null },
      { id: 'g4', ronde_id: R2, baan_nummer: 4, status: null, captain_speler_id: null },
      { id: 'g5', ronde_id: R2, baan_nummer: 5, status: 'gespeeld', captain_speler_id: null },
      { id: 'g6', ronde_id: R2, baan_nummer: 6, status: 'niet_gespeeld', captain_speler_id: null },
      { id: 'g7', ronde_id: R3, baan_nummer: 1, status: null, captain_speler_id: 's2' },
      { id: 'g8', ronde_id: R3, baan_nummer: 2, status: null, captain_speler_id: null },
      { id: 'g9', ronde_id: R2, baan_nummer: 7, status: null, captain_speler_id: null },
      { id: 'g10', ronde_id: R4, baan_nummer: 1, status: null, captain_speler_id: null },
      { id: 'g11', ronde_id: R2, baan_nummer: 8, status: null, captain_speler_id: null },
    ],
    groep_spelers: [
      gs('g1', 's1'), gs('g2', 's1'), gs('g3', 's1'), gs('g3', 's9', { is_invaller: true, vervangt_speler_id: 's1' }),
      gs('g4', 's1', { afwezig: true }), gs('g5', 's1'), gs('g6', 's1'), gs('g7', 's1'), gs('g7', 's2'),
      gs('g8', 's1', { is_invaller: true, vervangt_speler_id: 's3' }), gs('g9', 's1'), gs('g10', 's1'), gs('g11', 's2'),
    ],
    sets: [
      { groep_id: 'g2', games_team1: null, games_team2: null }, { groep_id: 'g5', games_team1: 6, games_team2: 2 },
      { groep_id: 'g9', games_team1: 3, games_team2: null }, { groep_id: 'g7', games_team1: null, games_team2: null },
    ],
    spelers: [{ id: 's1', voornaam: 'Ann', achternaam: 'Lee' }, { id: 's2', voornaam: 'Bob', achternaam: 'Ray' }, { id: 's3', voornaam: 'Cy', achternaam: 'Oak' }],
    stop_verzoeken: [
      { speler_id: 's1', wedstrijd_id: W, status: 'afgehandeld', reden: 'old', aangevraagd_op: '2026-12-01T10:00:00Z' },
      { speler_id: 's1', wedstrijd_id: W, status: 'open', reden: REDEN, aangevraagd_op: '2026-12-20T10:00:00Z' },
      { speler_id: 's2', wedstrijd_id: W, status: 'afgehandeld', reden: 'never shown', aangevraagd_op: '2026-12-10T10:00:00Z' },
      { speler_id: 's3', wedstrijd_id: W, status: 'ingetrokken', reden: null, aangevraagd_op: '2026-12-11T10:00:00Z' },
      { speler_id: 's3', wedstrijd_id: W, status: 'afgewezen', reden: null, aangevraagd_op: '2026-12-12T10:00:00Z' },
    ],
  }
  staat.fouten = {}
  staat.toegang = { ok: true, userId: 'auth-1', rol: 'beheerder' }
}
const groepIds = lijst => lijst.map(m => m.groep_id)

const tests = []
const test = (naam, fn) => tests.push([naam, fn])

test('remaining matches: only rounds Open/Volledig/Gepland without a result, planned, not absent, no substitute', async () => {
  data()
  const rest = await resterendeMatches(client, W, ['s1', 's2', 's3'])
  assert.deepEqual(groepIds(rest.get('s1')), ['g2', 'g10', 'g7']) // by round number: round 2, 3, 4
  assert.deepEqual(groepIds(rest.get('s2')), ['g11', 'g7'])
  assert.deepEqual(rest.get('s3'), [])
  const g2 = rest.get('s1')[0]
  assert.deepEqual(g2, { groep_id: 'g2', ronde_id: R2, ronde_nummer: 2, ronde_status: 'Open', baan_nummer: 2, captain: true })
  assert.equal(rest.get('s1')[2].ronde_status, 'Gepland')
  assert.equal(rest.get('s2').find(m => m.groep_id === 'g7').captain, true)
  assert.equal(rest.get('s1').find(m => m.groep_id === 'g7').captain, false)
})

test('remaining matches: a substitute, absent or a result removes the match; no rounds: none', async () => {
  data()
  staat.db.groep_spelers.push({ groep_id: 'g2', speler_id: 's8', is_invaller: true, afwezig: false, vervangt_speler_id: 's1' })
  staat.db.groep_spelers.find(r => r.groep_id === 'g10' && r.speler_id === 's1').afwezig = true
  staat.db.sets.find(s => s.groep_id === 'g7').games_team2 = 4
  assert.deepEqual(groepIds((await resterendeMatches(client, W, ['s1'])).get('s1')), [])
  data()
  staat.db.rondes.forEach(r => { r.status = 'Afgesloten' })
  assert.deepEqual((await resterendeMatches(client, W, ['s1'])).get('s1'), [])
})

test('the list: one entry per player, open wins, handled only while matches remain, withdrawn/declined left out', async () => {
  data()
  const lijst = await stopSpelers(client, W, { metReden: true })
  assert.deepEqual(lijst.map(s => [s.naam, s.status, s.resterend.length]), [['Ann Lee', 'open', 3], ['Bob Ray', 'afgehandeld', 2]])
  assert.equal(lijst[0].reden, REDEN)
  assert.equal(lijst[0].aangevraagd_op, '2026-12-20T10:00:00Z')
  const zonder = await stopSpelers(client, W, { metReden: false })
  assert.ok(zonder.every(s => !('reden' in s)))
  // Bob without remaining matches: no longer listed.
  staat.db.groep_spelers = staat.db.groep_spelers.filter(r => r.speler_id !== 's2')
  assert.deepEqual((await stopSpelers(client, W, { metReden: false })).map(s => s.naam), ['Ann Lee'])
  // An open request stays listed even without remaining matches.
  staat.db.groep_spelers = staat.db.groep_spelers.filter(r => r.speler_id !== 's1')
  assert.deepEqual((await stopSpelers(client, W, { metReden: false })).map(s => [s.naam, s.resterend.length]), [['Ann Lee', 0]])
})

test('Action needed: open requests by name; handled players only with matches in an OPEN round, counted there', async () => {
  data()
  const rij = { id: W, naam: 'Winter', status: 'Actief', club_id: C }
  assert.deepEqual(await stopActieOverzicht(client, [rij]), { [W]: { naam: 'Winter', open: ['Ann Lee'], gestopt: [{ naam: 'Bob Ray', aantal: 1 }] } })
  // Bob's only remaining match in a planned round: not an action yet.
  staat.db.groep_spelers = staat.db.groep_spelers.filter(r => !(r.speler_id === 's2' && r.groep_id === 'g11'))
  assert.deepEqual((await stopActieOverzicht(client, [rij]))[W].gestopt, [])
  // Nothing open and nothing to arrange: no line at all.
  staat.db.stop_verzoeken = staat.db.stop_verzoeken.filter(v => v.speler_id === 's2')
  assert.deepEqual(await stopActieOverzicht(client, [rij]), {})
})

test('Action needed: demo club, demo/test names and competitions that are not Actief are left out; no reason anywhere', async () => {
  for (const [opties, rij] of [
    [{ isDemo: true }, { naam: 'Winter', status: 'Actief' }],
    [{}, { naam: 'TEST winter', status: 'Actief' }],
    [{}, { naam: ' demo league', status: 'Actief' }],
    [{}, { naam: 'Winter', status: 'Concept' }],
  ]) {
    data(opties)
    assert.deepEqual(await stopActieOverzicht(client, [{ id: W, club_id: C, ...rij }]), {}, JSON.stringify(rij))
  }
  data()
  const tekst = JSON.stringify(await stopActieOverzicht(client, [{ id: W, naam: 'Winter', status: 'Actief', club_id: C }]))
  assert.ok(!tekst.includes(REDEN) && !tekst.includes('never shown'))
})

test('stopped = handled request AND not bevestigd: a player added back is not listed anywhere; an open request is unaffected', async () => {
  const rij = { id: W, naam: 'Winter', status: 'Actief', club_id: C }
  // Bob (handled) is afgemeld: listed, counted.
  data()
  staat.db.deelnames = [{ wedstrijd_id: W, speler_id: 's2', uitnodiging_status: 'afgemeld' }]
  assert.deepEqual((await stopSpelers(client, W, { metReden: false })).map(s => [s.naam, s.status]), [['Ann Lee', 'open'], ['Bob Ray', 'afgehandeld']])
  assert.deepEqual((await stopActieOverzicht(client, [rij]))[W].gestopt, [{ naam: 'Bob Ray', aantal: 1 }])
  // Bob was added back (bevestigd again): not under Stopped players, not in Action needed, not on the round page.
  // Ann's open request stays, even though she is bevestigd, and her older handled request does not matter.
  staat.db.deelnames = [{ wedstrijd_id: W, speler_id: 's2', uitnodiging_status: 'bevestigd' }, { wedstrijd_id: W, speler_id: 's1', uitnodiging_status: 'bevestigd' }]
  assert.deepEqual((await stopSpelers(client, W, { metReden: false })).map(s => [s.naam, s.status]), [['Ann Lee', 'open']])
  assert.deepEqual(await stopActieOverzicht(client, [rij]), { [W]: { naam: 'Winter', open: ['Ann Lee'], gestopt: [] } })
  const ronde = await competitieRoute.GET(new Request(`https://comp.test/api/wedstrijden/${W}/stop-verzoeken?ronde_id=${R2}`), { params: { id: W } })
  assert.deepEqual((await ronde.json()).spelers.map(s => s.naam), ['Ann Lee'])
  // Bevestigd in ANOTHER competition does not count.
  staat.db.deelnames = [{ wedstrijd_id: U(99), speler_id: 's2', uitnodiging_status: 'bevestigd' }]
  assert.ok((await stopSpelers(client, W, { metReden: false })).some(s => s.naam === 'Bob Ray'))
  // A database error on that lookup is an error, never a list.
  staat.fouten.deelnames = { code: 'XX000', message: 'boom' }
  await assert.rejects(stopSpelers(client, W, { metReden: false }))
})

test('competition route: the full list with the reason; ?ronde_id only that round and without the reason', async () => {
  data()
  const vraag = async (q = '') => {
    const res = await competitieRoute.GET(new Request(`https://comp.test/api/wedstrijden/${W}/stop-verzoeken${q}`), { params: { id: W } })
    return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') }
  }
  const alles = await vraag()
  assert.equal(alles.status, 200)
  assert.equal(alles.cache, 'no-store')
  assert.equal(alles.body.spelers[0].reden, REDEN)
  const ronde = await vraag(`?ronde_id=${R2}`)
  assert.deepEqual(ronde.body.spelers.map(s => [s.naam, groepIds(s.resterend)]), [['Ann Lee', ['g2']], ['Bob Ray', ['g11']]])
  assert.ok(!JSON.stringify(ronde.body).includes(REDEN))
  assert.deepEqual((await vraag(`?ronde_id=${R1}`)).body.spelers, []) // closed round: nothing remains
  assert.equal((await vraag('?ronde_id=nope')).status, 400)
  data({ status: 'Concept' })
  assert.deepEqual((await vraag()).body, { spelers: [] })
  data()
  staat.toegang = { ok: false, reden: 'andere_club' }
  assert.equal((await vraag()).status, 403)
  staat.toegang = { ok: false, reden: 'niet_ingelogd' }
  assert.equal((await vraag()).status, 401)
  data()
  staat.fouten.groepen = { code: '08006', message: 'connection failure' }
  logs.length = 0
  assert.equal((await vraag()).status, 500)
  assert.ok(logs.includes('Leave requests: competition list failed: 08006 connection failure'))
})

;(async () => {
  let fout = 0
  for (const [naam, fn] of tests) {
    try { await fn(); stil('ok  ', naam) } catch (e) { fout++; stil('FAIL', naam, '\n', e.stack.split('\n').slice(0, 3).join('\n')) }
  }
  stil(fout ? `${fout} of ${tests.length} tests failed` : `All ${tests.length} tests passed`)
  process.exit(fout ? 1 : 0)
})()
