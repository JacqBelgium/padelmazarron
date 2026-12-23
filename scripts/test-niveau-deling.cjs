// Tests for showing a shared level (step 6b): GET /api/wedstrijden/[id]/niveaus and GET /api/invallers/kandidaten
// with a fake Supabase (service role and session). No database, no network.
// Run from the comp folder: node scripts/test-niveau-deling.cjs
const path = require('path'), fs = require('fs'), Module = require('module'), assert = require('assert')
const root = path.resolve(__dirname, '..')
const ts = require(path.join(root, 'node_modules/typescript'))
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'),
  { compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true, jsx: 'react-jsx' } }).outputText, f)
Module._extensions['.tsx'] = Module._extensions['.ts']
const FAKES = {
  '@supabase/supabase-js': path.join(__dirname, '__fake_supabase__'),
  '@/lib/supabase/server': path.join(__dirname, '__fake_session__'),
}
const laad = Module._resolveFilename
Module._resolveFilename = function (n, ...r) {
  if (FAKES[n]) return FAKES[n]
  return laad.call(this, n.startsWith('@/') ? path.join(root, 'src', n.slice(2)) : n, ...r)
}
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'

// ── Fake database ─────────────────────────────────────────
let db, beller // beller: the logged-in caller's gebruikers row, or null
function bouwer(tabel) {
  const filters = []
  let enkel = false, orde = null, lim = null, bereik = null
  const b = {
    select() { return b },
    eq(k, v) { filters.push((r) => r[k] === v); return b },
    in(k, v) { filters.push((r) => v.includes(r[k])); return b },
    not(k, _op, v) { filters.push((r) => r[k] !== v && r[k] !== undefined); return b },
    order(k, o) { orde = orde ?? [k, o?.ascending !== false]; return b },
    limit(n) { lim = n; return b },
    range(van, tot) { bereik = [van, tot]; return b },
    maybeSingle() { enkel = true; return b },
    single() { enkel = true; return b },
    then(ok, nok) {
      return Promise.resolve().then(() => {
        let rijen = (db[tabel] ?? []).filter((r) => filters.every((f) => f(r)))
        if (orde) { const [k, asc] = orde; rijen = [...rijen].sort((a, c) => (a[k] < c[k] ? -1 : a[k] > c[k] ? 1 : 0) * (asc ? 1 : -1)) }
        if (bereik) rijen = rijen.slice(bereik[0], bereik[1] + 1)
        if (lim) rijen = rijen.slice(0, lim)
        return { data: enkel ? rijen[0] ?? null : rijen.map((r) => ({ ...r })), error: null }
      }).then(ok, nok)
    },
  }
  return b
}
require.cache[FAKES['@supabase/supabase-js']] = { id: 'f', filename: 'f', loaded: true, exports: { createClient: () => ({ from: bouwer }) } }
require.cache[FAKES['@/lib/supabase/server']] = { id: 's', filename: 's', loaded: true, exports: { createClient: () => ({
  auth: { getUser: async () => ({ data: { user: beller ? { id: 'auth-beller' } : null } }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: beller }) }) }) }),
}) } }

const niveausRoute = require(path.join(root, 'src/app/api/wedstrijden/[id]/niveaus/route.ts'))
const kandidatenRoute = require(path.join(root, 'src/app/api/invallers/kandidaten/route.ts'))
const { deeltNiveau } = require(path.join(root, 'src/lib/niveau-deling.ts'))
const { niveauBadgeTekst, leesNiveauStatus, niveauSorteerwaarde } = require(path.join(root, 'src/components/NiveauBadge.tsx'))

// ── Fixture ───────────────────────────────────────────────
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const C1 = U(1), C2 = U(2), W = U(10), R1 = U(20), G1 = U(30)
const A1 = U(101), A2 = U(102), A3 = U(103), A4 = U(104)
const BEHEERDER = { club_id: C1, rol: 'beheerder', is_demo: false }
const SUPER_ADMIN = { club_id: C2, rol: 'admin', is_demo: false }
const DEMO = { club_id: C1, rol: 'beheerder', is_demo: true }
const t = (dag) => `2026-12-${String(dag).padStart(2, '0')}T10:00:00Z`
const toest = (profiel_id, gegeven, tekstversie, dag, club_id = C1, doel = 'niveau_delen_organisatie') => ({ profiel_id, gegeven, tekstversie, tijdstip: t(dag), club_id, doel })

function reset() {
  beller = BEHEERDER
  const sp = (id, profiel_id, x = {}) => ({ id, profiel_id, club_id: C1, status: 'Actief', voornaam: 'P', achternaam: id, email: `${id}@spelers.be`, ...x })
  db = {
    wedstrijden: [{ id: W, club_id: C1 }],
    clubs: [{ id: C1, sport: 'padel' }],
    uitnodigingen: [],
    spelers: [
      sp('s1', 'p1'), // level 6, shares (v3, this club)
      sp('s2', 'p2'), // level 4, consent v2 only
      sp('s3', 'p3'), // level 5, shared then withdrew
      sp('s4', 'p4'), // level 7, shares with ANOTHER club
      sp('s5', null), // no profile
      sp('s6', 'p6'), // no level, but consent
      sp('s7', 'p7'), // level 3, withdrew then shared again
      // The four planned players of the match (confirmed participants).
      sp(A1, 'pa1'), sp(A2, 'pa2'), sp(A3, 'pa3'), sp(A4, 'pa4'),
    ],
    gebruiker_niveaus: [
      ['p1', 6], ['p2', 4], ['p3', 5], ['p4', 7], ['p7', 3], ['pa1', 6], ['pa3', 6], ['pa4', 6],
    ].map(([gebruiker_id, niveau]) => ({ gebruiker_id, niveau, sport: 'padel' })),
    toestemmingen: [
      toest('p1', true, 'v3', 1),
      toest('p2', true, 'v2', 1),
      toest('p3', true, 'v3', 1), toest('p3', false, 'v3', 5),
      toest('p4', true, 'v3', 1, C2),
      toest('p6', true, 'v3', 1),
      toest('p7', false, 'v3', 1), toest('p7', true, 'v3', 6),
      toest('p1', false, 'v3', 9, C1, 'competitie_communicatie'), // another purpose: never counts
    ],
    deelnames: [A1, A2, A3, A4].map((speler_id, i) => ({ id: i + 1, wedstrijd_id: W, speler_id, uitnodiging_status: 'bevestigd' })),
    groepen: [{
      id: G1, status: 'gepland', ronde_id: R1,
      rondes: { id: R1, status: 'Open', wedstrijd_id: W, wedstrijden: { id: W, club_id: C1 } },
      sets: [{ id: 'set1', set_nummer: 1, team1_speler1_id: A1, team1_speler2_id: A2, team2_speler1_id: A3, team2_speler2_id: A4, games_team1: null, games_team2: null }],
      groep_spelers: [A1, A2, A3, A4].map((speler_id) => ({ speler_id })),
    }],
  }
}

async function niveaus() {
  const res = await niveausRoute.GET(new Request(`https://comp.example/api/wedstrijden/${W}/niveaus`), { params: { id: W } })
  const tekst = await res.text()
  return { status: res.status, cache: res.headers.get('cache-control'), tekst, body: JSON.parse(tekst) }
}
async function kandidaten(afwezige = A1) {
  const res = await kandidatenRoute.GET(new Request(`https://comp.example/api/invallers/kandidaten?groep_id=${G1}&speler_id=${afwezige}`))
  const tekst = await res.text()
  return { status: res.status, tekst, body: JSON.parse(tekst) }
}

const tests = {
  async 'consent true v3 for this club shows number and label'() {
    reset()
    const r = await niveaus()
    assert.equal(r.status, 200)
    assert.equal(r.cache, 'no-store')
    assert.deepEqual(r.body.niveaus.s1, { bekend: true, niveau: 6, label: 'Intermediate' })
  },
  async 'consent v2 does not show the number'() {
    reset()
    assert.deepEqual((await niveaus()).body.niveaus.s2, { bekend: true })
  },
  async 'withdrawn (newest row false) does not; withdrawn then given again (newest true) does'() {
    reset()
    const n = (await niveaus()).body.niveaus
    assert.deepEqual(n.s3, { bekend: true })
    assert.deepEqual(n.s7, { bekend: true, niveau: 3, label: 'Sub-top' })
  },
  async 'consent for another club does not'() {
    reset()
    assert.deepEqual((await niveaus()).body.niveaus.s4, { bekend: true })
  },
  async 'no profile: Level unknown; consent without a level: Level unknown'() {
    reset()
    const n = (await niveaus()).body.niveaus
    assert.deepEqual(n.s5, { bekend: false })
    assert.deepEqual(n.s6, { bekend: false })
    assert.equal(niveauBadgeTekst(leesNiveauStatus(n.s5)), 'Level unknown')
  },
  async 'Super Admin sees known / unknown only, never a number'() {
    reset(); beller = SUPER_ADMIN
    const r = await niveaus()
    assert.equal(r.status, 200)
    for (const waarde of Object.values(r.body.niveaus)) assert.deepEqual(Object.keys(waarde), ['bekend'])
    assert.deepEqual(r.body.niveaus.s1, { bekend: true })
    assert.equal(niveauBadgeTekst(leesNiveauStatus(r.body.niveaus.s1)), 'Level known (not shared)')
  },
  async 'demo users get 403, not logged in 401, another club 403'() {
    reset(); beller = DEMO
    assert.equal((await niveaus()).status, 403)
    beller = null
    assert.equal((await niveaus()).status, 401)
    beller = { club_id: C2, rol: 'beheerder', is_demo: false }
    assert.equal((await niveaus()).status, 403)
  },
  async 'not padel: no numbers'() {
    reset(); db.clubs[0].sport = 'tennis'
    db.gebruiker_niveaus.forEach((n) => { n.sport = 'tennis' })
    for (const waarde of Object.values((await niveaus()).body.niveaus)) assert.equal(waarde.niveau, undefined)
  },
  async 'the response has no extra fields: no profile ids, e-mail addresses or anything else'() {
    reset()
    const r = await niveaus()
    assert.deepEqual(Object.keys(r.body), ['niveaus'])
    for (const [id, waarde] of Object.entries(r.body.niveaus)) {
      assert.ok(id.startsWith('s') || [A1, A2, A3, A4].includes(id), id)
      const sleutels = Object.keys(waarde).sort().join(',')
      assert.ok(sleutels === 'bekend' || sleutels === 'bekend,label,niveau', sleutels)
    }
    assert.ok(!/@|"p\d|"pa\d|profiel|tekstversie|tijdstip/.test(r.tekst), r.tekst)
  },
  'newest-row rule ignores other clubs'() {
    const rijen = [toest('x', true, 'v3', 1), toest('x', false, 'v3', 2, C2)]
    assert.deepEqual([...deeltNiveau(rijen, C1)], ['x'])
    assert.deepEqual([...deeltNiveau([toest('y', true, 'v4', 3)], C1)], [])
  },
  'badge texts and sort order'() {
    assert.equal(niveauBadgeTekst({ bekend: true, niveau: 6, label: 'Intermediate' }), '6 - Intermediate')
    assert.equal(niveauBadgeTekst({ bekend: true }), 'Level known (not shared)')
    assert.equal(niveauBadgeTekst({ bekend: false }), 'Level unknown')
    assert.deepEqual(leesNiveauStatus({ bekend: true, niveau: 2, label: 'National top', extra: 'x' }), { bekend: true, niveau: 2, label: 'National top' })
    assert.ok(niveauSorteerwaarde({ bekend: true, niveau: 1, label: 'Elite / Pro' }) < niveauSorteerwaarde({ bekend: true, niveau: 9, label: 'Beginner (new to padel)' }))
    assert.ok(niveauSorteerwaarde({ bekend: true, niveau: 9, label: 'Beginner (new to padel)' }) < niveauSorteerwaarde({ bekend: true }))
    assert.equal(niveauSorteerwaarde(undefined), niveauSorteerwaarde({ bekend: false }))
  },
  async 'candidates: matching rules unchanged; the number is only added'() {
    reset()
    const lijst = (r) => r.body.kandidaten.map((k) => `${k.id}:${k.niveau}`)
    db.toestemmingen.push(toest('pa1', true, 'v3', 1)) // the absent player shares too
    const metDeling = await kandidaten()
    assert.equal(metDeling.status, 200)
    // Level 6 absent: s1 (6) same, s5 / s6 unknown; s2 (4), s3 (5), s4 (7), s7 (3) differ and are left out, as before.
    assert.deepEqual(lijst(metDeling), ['s1:gelijk', 's5:onbekend', 's6:onbekend'])
    assert.deepEqual(metDeling.body.kandidaten.find((k) => k.id === 's1').niveau_zichtbaar, { niveau: 6, label: 'Intermediate' })
    assert.equal(metDeling.body.kandidaten.find((k) => k.id === 's5').niveau_zichtbaar, undefined)

    beller = SUPER_ADMIN
    const alsSuperAdmin = await kandidaten()
    assert.deepEqual(lijst(alsSuperAdmin), lijst(metDeling))
    assert.ok(alsSuperAdmin.body.kandidaten.every((k) => k.niveau_zichtbaar === undefined))

    beller = BEHEERDER
    db.toestemmingen = []
    const zonderDeling = await kandidaten()
    assert.deepEqual(lijst(zonderDeling), lijst(metDeling))
    assert.ok(zonderDeling.body.kandidaten.every((k) => k.niveau_zichtbaar === undefined))
  },
  async "candidates: 'same level' never reveals a hidden level of the absent player"() {
    reset() // a1 (level 6) does not share; s1 (level 6) does
    const s1 = (await kandidaten()).body.kandidaten.find((k) => k.id === 's1')
    assert.equal(s1.niveau, 'gelijk')
    assert.equal(s1.niveau_zichtbaar, undefined)
    // Absent player without a level: the relation is 'onbekend', so s1's own shared level can be shown.
    const bijA2 = (await kandidaten(A2)).body.kandidaten
    assert.deepEqual(bijA2.find((k) => k.id === 's1'), { id: 's1', naam: 'P s1', bron: 'club', niveau: 'onbekend', niveau_zichtbaar: { niveau: 6, label: 'Intermediate' } })
    assert.ok(!/@|"p\d|profiel/.test(JSON.stringify(bijA2)))
  },
}

;(async () => {
  const logs = []
  for (const k of ['log', 'error', 'warn']) console[k] = (...a) => logs.push(a.map(String).join(' '))
  let fouten = 0
  for (const [naam, test] of Object.entries(tests)) {
    try { await test(); process.stdout.write(`ok   ${naam}\n`) }
    catch (e) { fouten++; process.stdout.write(`FAIL ${naam}\n     ${e.message}\n`) }
  }
  if (logs.length) process.stdout.write(`logs:\n${logs.join('\n')}\n`)
  process.stdout.write(fouten ? `${fouten} failed\n` : 'All tests passed\n')
  process.exit(fouten ? 1 : 0)
})()
