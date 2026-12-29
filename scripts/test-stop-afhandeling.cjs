// Tests for handling a request to leave an Actief competition (lib/stop-verzoek-afhandeling.ts and the two routes
// under /api/wedstrijden/[id]/stop-verzoeken/[verzoekId]/), the standings with a stopped player, the substitute
// exclusion and the captain reminder for a captain who stopped.
// Fake Supabase (service role), fake access check, fake mail. No database, no network.
// Run from the comp folder: node scripts/test-stop-afhandeling.cjs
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
delete process.env.RESEND_API_KEY

// ── Fake Supabase ─────────────────────────────────────────
// staat.fout['update:deelnames'] = error  -> that operation fails. staat.voor['update:stop_verzoeken'] = fn -> runs
// just before that operation (to simulate a second call that wins). staat.log: every write.
const staat = { db: {}, fout: {}, voor: {}, log: [], toegang: { ok: true, userId: 'auth-1', rol: 'beheerder' }, ingelogd: true }
const EMBED_SLEUTEL = { spelers: 'speler_id' }
class Q {
  constructor(t) { this.t = t; this.f = []; this.op = 'select' }
  add(fn) { this.f.push(fn); return this }
  select(kolommen) { if (this.op === 'select') this.kolommen = kolommen ?? ''; this.terug = true; return this }
  eq(k, v) { return this.add(r => r[k] === v) }
  in(k, v) { return this.add(r => v.includes(r[k])) }
  not(k, op, v) { return this.add(r => !(op === 'is' && v === null ? r[k] === null || r[k] === undefined : r[k] === v)) }
  order(k, o) { this.ord = [k, o?.ascending !== false]; return this }
  range(van, tot) { this.rng = [van, tot]; return this }
  limit(n) { this.lim = n; return this }
  maybeSingle() { this.one = 'maybe'; return this }
  single() { this.one = 'single'; return this }
  update(v) { this.op = 'update'; this.vals = v; return this }
  insert(v) { this.op = 'insert'; this.vals = v; return this }
  delete() { this.op = 'delete'; return this }
  then(ok, nok) { return Promise.resolve().then(() => this.run()).then(ok, nok) }
  run() {
    const sleutel = `${this.op}:${this.t}`
    staat.voor[sleutel]?.()
    if (staat.fout[sleutel]) return { data: null, error: staat.fout[sleutel] }
    const tabel = staat.db[this.t] ?? (staat.db[this.t] = [])
    if (this.op === 'insert') {
      const rijen = (Array.isArray(this.vals) ? this.vals : [this.vals]).map(v => ({ id: `nieuw-${tabel.length}`, ...v }))
      tabel.push(...rijen); staat.log.push({ op: 'insert', t: this.t, vals: this.vals })
      return { data: this.one ? rijen[0] : rijen, error: null }
    }
    let rijen = tabel.filter(r => this.f.every(f => f(r)))
    if (this.op === 'update') {
      rijen.forEach(r => Object.assign(r, this.vals))
      staat.log.push({ op: 'update', t: this.t, vals: this.vals, ids: rijen.map(r => r.id) })
      return { data: this.terug ? rijen.map(r => ({ id: r.id })) : null, error: null }
    }
    if (this.op === 'delete') {
      staat.db[this.t] = tabel.filter(r => !rijen.includes(r)); staat.log.push({ op: 'delete', t: this.t, ids: rijen.map(r => r.id) })
      return { data: rijen, error: null }
    }
    if (this.ord) { const [k, asc] = this.ord; rijen = [...rijen].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1)) }
    if (this.rng) rijen = rijen.slice(this.rng[0], this.rng[1] + 1)
    if (this.lim) rijen = rijen.slice(0, this.lim)
    const embeds = [...(this.kolommen ?? '').matchAll(/(\w+)\(/g)].map(m => m[1]).filter(n => EMBED_SLEUTEL[n])
    const kopie = r => {
      const uit = { ...r }
      for (const n of embeds) uit[n] = (staat.db[n] ?? []).find(x => x.id === r[EMBED_SLEUTEL[n]]) ?? null
      return uit
    }
    if (this.one) return { data: rijen[0] ? kopie(rijen[0]) : null, error: null }
    return { data: rijen.map(kopie), error: null }
  }
}
const cache = (k, exports) => { require.cache[FAKES[k]] = { id: k, filename: k, loaded: true, exports } }
const client = { from: t => new Q(t) }
cache('@supabase/supabase-js', { createClient: () => client })
cache('@/lib/api-auth', { wedstrijdToegang: async () => staat.toegang, isIngelogd: async () => staat.ingelogd })
cache('@/lib/supabase/server', { createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) })
cache('resend', { Resend: class { constructor() { this.emails = { send: async () => ({ error: null }) } } } })

const logs = []
const stil = console.error
console.error = (...a) => logs.push(a.map(String).join(' '))

const { bevestigStopVerzoek, wijsStopVerzoekAf, gestoptEmail, AFHANDEL_MELDINGEN: M } = require(path.join(root, 'src/lib/stop-verzoek-afhandeling.ts'))
const bevestigRoute = require(path.join(root, 'src/app/api/wedstrijden/[id]/stop-verzoeken/[verzoekId]/bevestigen/route.ts'))
const afwijsRoute = require(path.join(root, 'src/app/api/wedstrijden/[id]/stop-verzoeken/[verzoekId]/afwijzen/route.ts'))
const standRoute = require(path.join(root, 'src/app/api/pdf/stand/route.ts'))
const { inStand, telPunten } = require(path.join(root, 'src/lib/stand.ts'))
const invallers = require(path.join(root, 'src/lib/invallers.ts'))
const niveauDeling = require(path.join(root, 'src/lib/niveau-deling.ts'))
const kandidatenRoute = require(path.join(root, 'src/app/api/invallers/kandidaten/route.ts'))
const invallerRoute = require(path.join(root, 'src/app/api/invallers/route.ts'))
const { planHerinneringen } = require(path.join(root, 'src/lib/baan-herinneringen.ts'))

const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const W = U(1), C = U(2), W2 = U(3), V1 = U(21), V2 = U(22), V3 = U(23), V4 = U(24), R1 = U(31), R2 = U(32)
const ANN = 'ann.lee@example.test', BOB = 'bob.ray@example.test', TEL = '+32 470 12 34 56'
const REDEN = 'Knee injury, sorry'

// Ann (s1) asked to leave (V1, open); Bob (s2) asked too (V2, open); Cy (s3) left while the competition was Concept
// (afgemeld, no points); Dee (s4) withdrew her request (V3). V4 belongs to another competition.
function data({ naam = 'Winter', status = 'Actief', isDemo = false } = {}) {
  staat.db = {
    wedstrijden: [{ id: W, naam, status, club_id: C, datum_van: '2026-10-01', toon_forfaits_publiek: false, competitie_soort: 'mixed' },
      { id: W2, naam: 'Other', status: 'Actief', club_id: C }],
    clubs: [{ id: C, naam: 'Club', is_demo: isDemo }],
    tenant_config: [],
    spelers: [
      { id: 's1', voornaam: 'Ann', achternaam: 'Lee', email: ANN, telefoon: TEL, club_id: C, status: 'Actief' },
      { id: 's2', voornaam: 'Bob', achternaam: 'Ray', email: BOB, club_id: C, status: 'Actief' },
      { id: 's3', voornaam: 'Cy', achternaam: 'Oak', email: 'cy@example.test', club_id: C, status: 'Actief' },
      { id: 's4', voornaam: 'Dee', achternaam: 'Fox', email: 'dee@example.test', club_id: C, status: 'Actief' },
      { id: 's5', voornaam: 'Eve', achternaam: 'Ash', email: 'eve@example.test', club_id: C, status: 'Actief' },
    ],
    stop_verzoeken: [
      { id: V1, wedstrijd_id: W, speler_id: 's1', status: 'open', reden: REDEN, afgehandeld_op: null, afgehandeld_door: null },
      { id: V2, wedstrijd_id: W, speler_id: 's2', status: 'open', reden: null, afgehandeld_op: null, afgehandeld_door: null },
      { id: V3, wedstrijd_id: W, speler_id: 's4', status: 'ingetrokken', reden: null, afgehandeld_op: null, afgehandeld_door: null },
      { id: V4, wedstrijd_id: W2, speler_id: 's1', status: 'open', reden: null, afgehandeld_op: null, afgehandeld_door: null },
    ],
    deelnames: [
      { id: 'd1', wedstrijd_id: W, speler_id: 's1', uitnodiging_status: 'bevestigd' },
      { id: 'd2', wedstrijd_id: W, speler_id: 's2', uitnodiging_status: 'bevestigd' },
      { id: 'd3', wedstrijd_id: W, speler_id: 's3', uitnodiging_status: 'afgemeld' },
      { id: 'd4', wedstrijd_id: W, speler_id: 's4', uitnodiging_status: 'bevestigd' },
      { id: 'd5', wedstrijd_id: W2, speler_id: 's1', uitnodiging_status: 'bevestigd' },
    ],
    uitnodigingen: [
      { id: 'u1', wedstrijd_id: W, speler_id: 's1', email: ANN, status: 'geaccepteerd' },
      { id: 'u2', wedstrijd_id: W, speler_id: 's1', email: ANN, status: 'wachtlijst' },
      { id: 'u3', wedstrijd_id: W, speler_id: null, email: ' Ann.Lee@Example.test ', status: 'uitgenodigd' },
      { id: 'u4', wedstrijd_id: W, speler_id: 's2', email: BOB, status: 'geaccepteerd' },
      { id: 'u5', wedstrijd_id: W, speler_id: 's1', email: ANN, status: 'verlopen' },
      { id: 'u6', wedstrijd_id: W2, speler_id: 's1', email: ANN, status: 'geaccepteerd' },
    ],
    rondes: [{ id: R1, wedstrijd_id: W, ronde_nummer: 1, status: 'Afgesloten' }, { id: R2, wedstrijd_id: W, ronde_nummer: 2, status: 'Open' }],
    groepen: [{ id: 'g1', ronde_id: R1, baan_nummer: 1, status: 'gespeeld', captain_speler_id: 's1' }, { id: 'g2', ronde_id: R2, baan_nummer: 1, status: null, captain_speler_id: 's1' }],
    groep_spelers: [
      { id: 'gs1', groep_id: 'g1', speler_id: 's1', is_invaller: false, afwezig: false }, { id: 'gs2', groep_id: 'g1', speler_id: 's2', is_invaller: false, afwezig: false },
      { id: 'gs3', groep_id: 'g2', speler_id: 's1', is_invaller: false, afwezig: false }, { id: 'gs4', groep_id: 'g2', speler_id: 's2', is_invaller: false, afwezig: false },
    ],
    sets: [
      { id: 'set1', groep_id: 'g1', set_nummer: 1, team1_speler1_id: 's1', team1_speler2_id: 's4', team2_speler1_id: 's2', team2_speler2_id: 's5', games_team1: 6, games_team2: 3 },
      { id: 'set2', groep_id: 'g2', set_nummer: 1, team1_speler1_id: 's1', team1_speler2_id: 's4', team2_speler1_id: 's2', team2_speler2_id: 's5', games_team1: null, games_team2: null },
    ],
    punten: [
      { id: 'p1', wedstrijd_id: W, speler_id: 's1', ronde_id: R1, games_gewonnen: 6, set_gewonnen: true, is_invaller: false, afwezig: false },
      { id: 'p2', wedstrijd_id: W, speler_id: 's2', ronde_id: R1, games_gewonnen: 3, set_gewonnen: false, is_invaller: false, afwezig: false },
      { id: 'p4', wedstrijd_id: W, speler_id: 's4', ronde_id: R1, games_gewonnen: 6, set_gewonnen: true, is_invaller: false, afwezig: false },
    ],
  }
  staat.fout = {}; staat.voor = {}; staat.log = []
  staat.toegang = { ok: true, userId: 'auth-1', rol: 'beheerder' }; staat.ingelogd = true
  logs.length = 0
}

let mails = []
const verstuurOk = async m => { mails.push(m); return { ok: true } }
const rij = (t, id) => staat.db[t].find(r => r.id === id)
const statussen = (t, ids) => ids.map(id => rij(t, id).status ?? rij(t, id).uitnodiging_status)
const resultaten = () => JSON.stringify(['groep_spelers', 'sets', 'punten', 'groepen', 'rondes'].map(t => staat.db[t]))
const bevestig = (extra = {}) => bevestigStopVerzoek(client, { wedstrijdId: W, verzoekId: V1, userId: 'auth-1', verstuur: verstuurOk, ...extra })
const schrijfacties = () => staat.log.map(l => `${l.op}:${l.t}`)

const tests = []
const test = (naam, fn) => tests.push([naam, fn])

test('confirm: request handled, participation afgemeld, the player\'s invitations withdrawn, one mail, results untouched', async () => {
  data(); mails = []
  const voor = resultaten()
  const uit = await bevestig()
  assert.deepEqual(uit, { ok: true, mail: 'verstuurd' })
  const v = rij('stop_verzoeken', V1)
  assert.equal(v.status, 'afgehandeld'); assert.equal(v.afgehandeld_door, 'auth-1'); assert.ok(!Number.isNaN(Date.parse(v.afgehandeld_op)))
  assert.deepEqual(statussen('deelnames', ['d1', 'd2', 'd5']), ['afgemeld', 'bevestigd', 'bevestigd'])
  assert.deepEqual(statussen('uitnodigingen', ['u1', 'u2', 'u3', 'u4', 'u5', 'u6']), ['ingetrokken', 'ingetrokken', 'ingetrokken', 'geaccepteerd', 'verlopen', 'geaccepteerd'])
  assert.equal(rij('stop_verzoeken', V4).status, 'open') // the same player in another competition
  assert.equal(resultaten(), voor)
  assert.ok(!schrijfacties().some(a => a.startsWith('delete') || a.startsWith('insert')))
  assert.ok(!schrijfacties().some(a => /groep_spelers|sets|punten|groepen|rondes/.test(a)))
  assert.equal(mails.length, 1)
  assert.equal(mails[0].to, ANN)
  assert.equal(mails[0].subject, 'You left Winter')
  assert.ok(mails[0].html.includes('The initiator confirmed that you left Winter. Your results so far stay in the standings.'))
})

test('double confirm: the second call is refused, changes nothing and sends no second mail', async () => {
  data(); mails = []
  await bevestig()
  staat.log = []
  const tweede = await bevestig()
  assert.deepEqual(tweede, { ok: false, status: 409, fout: M.alBevestigd })
  assert.deepEqual(staat.log, [])
  assert.equal(mails.length, 1)
})

test('race: another call handles the request between the check and the claim; this one loses and does nothing', async () => {
  data(); mails = []
  staat.voor['update:stop_verzoeken'] = () => { rij('stop_verzoeken', V1).status = 'afgehandeld'; staat.voor = {} }
  const uit = await bevestig()
  assert.deepEqual(uit, { ok: false, status: 409, fout: M.alBevestigd })
  assert.deepEqual(statussen('deelnames', ['d1']), ['bevestigd'])
  assert.deepEqual(statussen('uitnodigingen', ['u1', 'u2', 'u3']), ['geaccepteerd', 'wachtlijst', 'uitgenodigd'])
  assert.equal(mails.length, 0)
  // Two calls at once: exactly one wins.
  data(); mails = []
  const beide = await Promise.all([bevestig(), bevestig()])
  assert.deepEqual(beide.map(u => u.ok).sort(), [false, true])
  assert.equal(mails.length, 1)
  // A decline racing a confirm: the loser gets the winner's status.
  data()
  staat.voor['update:stop_verzoeken'] = () => { rij('stop_verzoeken', V1).status = 'afgewezen'; staat.voor = {} }
  assert.deepEqual(await bevestig(), { ok: false, status: 409, fout: M.alAfgewezen })
})

test('undo: a failing later step restores the earlier ones and reports an error, without a mail', async () => {
  const fris = () => { data(); mails = [] }
  const ongewijzigd = () => {
    const v = rij('stop_verzoeken', V1)
    assert.deepEqual([v.status, v.afgehandeld_op, v.afgehandeld_door], ['open', null, null])
    assert.deepEqual(statussen('deelnames', ['d1']), ['bevestigd'])
    assert.deepEqual(statussen('uitnodigingen', ['u1', 'u2', 'u3', 'u4']), ['geaccepteerd', 'wachtlijst', 'uitgenodigd', 'geaccepteerd'])
    assert.equal(mails.length, 0)
  }
  for (const stap of ['update:deelnames', 'select:deelnames', 'select:uitnodigingen', 'select:spelers']) {
    fris(); staat.fout[stap] = { code: 'XX000', message: 'boom' }
    assert.deepEqual(await bevestig(), { ok: false, status: 500, fout: M.serverfout }, stap)
    delete staat.fout[stap]; ongewijzigd()
  }
  // The invitation update fails after changing rows (worst case): they are put back too.
  fris()
  staat.voor['update:uitnodigingen'] = () => {
    staat.voor = {}
    ;['u1', 'u2', 'u3'].forEach(id => { rij('uitnodigingen', id).status = 'ingetrokken' })
    staat.fout['update:uitnodigingen'] = { code: 'XX000', message: 'boom' }
    staat.voor['update:uitnodigingen'] = () => { delete staat.fout['update:uitnodigingen']; staat.voor = {} }
  }
  assert.deepEqual(await bevestig(), { ok: false, status: 500, fout: M.serverfout })
  ongewijzigd()
  // After the failure a new confirm works.
  assert.equal((await bevestig()).ok, true)
  assert.ok(logs.every(l => !l.includes(ANN)))
})

test('decline: open -> afgewezen only, no mail; then neither decline nor confirm works again', async () => {
  data(); mails = []
  const uit = await wijsStopVerzoekAf(client, { wedstrijdId: W, verzoekId: V2, userId: 'auth-1' })
  assert.deepEqual(uit, { ok: true })
  const v = rij('stop_verzoeken', V2)
  assert.equal(v.status, 'afgewezen'); assert.equal(v.afgehandeld_door, 'auth-1'); assert.ok(v.afgehandeld_op)
  assert.deepEqual(schrijfacties(), ['update:stop_verzoeken'])
  assert.deepEqual(statussen('deelnames', ['d2']), ['bevestigd'])
  assert.equal(mails.length, 0)
  assert.deepEqual(await wijsStopVerzoekAf(client, { wedstrijdId: W, verzoekId: V2, userId: 'auth-1' }), { ok: false, status: 409, fout: M.alAfgewezen })
  assert.deepEqual(await bevestig({ verzoekId: V2 }), { ok: false, status: 409, fout: M.alAfgewezen })
})

test('wrong status, wrong competition, unknown request, not Actief: clear 404/409 and no writes', async () => {
  data()
  assert.deepEqual(await bevestig({ verzoekId: V3 }), { ok: false, status: 409, fout: M.ingetrokken })
  assert.deepEqual(await wijsStopVerzoekAf(client, { wedstrijdId: W, verzoekId: V3, userId: 'a' }), { ok: false, status: 409, fout: M.ingetrokken })
  assert.deepEqual(await bevestig({ verzoekId: V4 }), { ok: false, status: 404, fout: M.verzoekOnbekend })
  assert.deepEqual(await bevestig({ verzoekId: U(99) }), { ok: false, status: 404, fout: M.verzoekOnbekend })
  assert.deepEqual(await bevestig({ wedstrijdId: U(98) }), { ok: false, status: 404, fout: M.nietGevonden })
  for (const status of ['Concept', 'Afgesloten']) {
    data({ status })
    assert.deepEqual(await bevestig(), { ok: false, status: 409, fout: M.nietActief })
    assert.deepEqual(await wijsStopVerzoekAf(client, { wedstrijdId: W, verzoekId: V1, userId: 'a' }), { ok: false, status: 409, fout: M.nietActief })
  }
  assert.deepEqual(staat.log, [])
})

test('demo: never for a demo club (403, no writes) or a demo user; a test competition is handled but gets no mail', async () => {
  data({ isDemo: true }); mails = []
  assert.deepEqual(await bevestig(), { ok: false, status: 403, fout: M.demo })
  assert.deepEqual(await wijsStopVerzoekAf(client, { wedstrijdId: W, verzoekId: V1, userId: 'a' }), { ok: false, status: 403, fout: M.demo })
  assert.deepEqual(staat.log, [])
  for (const naam of ['TEST winter', ' demo cup']) {
    data({ naam }); mails = []
    assert.deepEqual(await bevestig(), { ok: true, mail: 'overgeslagen' })
    assert.equal(mails.length, 0)
  }
  // Routes: a demo user, not logged in, another club, invalid ids.
  data()
  const post = (route, w = W, v = V1) => route.POST(new Request('https://comp.test/x', { method: 'POST' }), { params: { id: w, verzoekId: v } })
    .then(async r => ({ status: r.status, body: await r.json() }))
  staat.toegang = { ok: false, reden: 'demo' }
  assert.deepEqual(await post(bevestigRoute), { status: 403, body: { fout: 'Not allowed in demo mode.' } })
  assert.deepEqual(await post(afwijsRoute), { status: 403, body: { fout: 'Not allowed in demo mode.' } })
  staat.toegang = { ok: false, reden: 'niet_ingelogd' }
  assert.equal((await post(bevestigRoute)).status, 401)
  staat.toegang = { ok: false, reden: 'andere_club' }
  assert.equal((await post(afwijsRoute)).status, 403)
  assert.deepEqual(staat.log, [])
  staat.toegang = { ok: true, userId: 'auth-9', rol: 'beheerder' }
  assert.equal((await post(bevestigRoute, 'nope')).status, 404)
  assert.equal((await post(bevestigRoute, W, 'nope')).status, 404)
  // Through the route: works; without RESEND_API_KEY the mail is not sent but the confirmation stands.
  assert.deepEqual(await post(bevestigRoute), { status: 200, body: { ok: true, mail: 'niet_verstuurd' } })
  assert.equal(rij('stop_verzoeken', V1).afgehandeld_door, 'auth-9')
  assert.deepEqual(await post(bevestigRoute), { status: 409, body: { fout: M.alBevestigd } })
  assert.deepEqual(await post(afwijsRoute, W, V2), { status: 200, body: { ok: true } })
  staat.fout['select:wedstrijden'] = { code: 'XX000', message: 'boom' }
  assert.deepEqual(await post(afwijsRoute, W, V2), { status: 500, body: { fout: M.serverfout } })
})

test('mail failure still confirms; only a code is logged, never the address', async () => {
  for (const verstuur of [async () => ({ ok: false, code: 'validation_error' }), async () => { throw new Error(`bad ${ANN}`) }, null]) {
    data()
    assert.deepEqual(await bevestig({ verstuur }), { ok: true, mail: 'niet_verstuurd' })
    assert.equal(rij('stop_verzoeken', V1).status, 'afgehandeld')
    assert.deepEqual(statussen('deelnames', ['d1']), ['afgemeld'])
    assert.ok(logs.length > 0 && logs.every(l => l.startsWith('Leave requests: mail failed:') && !l.includes(ANN) && !l.includes('@')), logs.join('|'))
  }
  // No valid address: nothing sent, still confirmed.
  data(); mails = []
  rij('spelers', 's1').email = 'not an address'
  assert.deepEqual(await bevestig(), { ok: true, mail: 'niet_verstuurd' })
  assert.equal(mails.length, 0)
})

test('the mail: no contact data, no names of others, no reason; the competition name is escaped', async () => {
  data(); mails = []
  await bevestig()
  const tekst = mails[0].subject + mails[0].html
  for (const verboden of [ANN, BOB, TEL, 'Bob', 'Ray', 'Lee', 'Cy', 'Dee', 'Eve', REDEN, 'Knee', 'tel:', 'mailto:']) assert.ok(!tekst.includes(verboden), verboden)
  assert.ok(mails[0].html.startsWith('<p>Hi Ann,</p>'))
  const vreemd = gestoptEmail({ voornaam: '<b>x</b>', competitie: 'A & <B>' })
  assert.ok(vreemd.html.includes('A &amp; &lt;B&gt;') && !vreemd.html.includes('<b>x</b>'))
  assert.equal(gestoptEmail({ voornaam: null, competitie: 'Winter' }).html.startsWith('<p>Hi,</p>'), true)
})

test('standings: a stopped player with points is listed with the points so far; a Concept leaver is not', async () => {
  data()
  await bevestig()
  const res = await standRoute.GET(new Request(`https://comp.test/api/pdf/stand?wedstrijd_id=${W}`))
  const body = await res.json()
  assert.equal(body.gestart, true)
  const van = voornaam => body.rijen.find(r => r.naam.startsWith(voornaam))
  assert.deepEqual([van('Ann').totaal_games, van('Ann').totaal_sets, van('Ann').rondes_gespeeld, van('Ann').positie], [6, 1, 1, 1])
  assert.deepEqual([van('Dee').totaal_games, van('Dee').positie], [6, 1])
  assert.deepEqual([van('Bob').totaal_games, van('Bob').positie], [3, 3])
  const namen = body.rijen.map(r => r.naam)
  assert.equal(namen.length, 3)
  assert.ok(namen.some(n => n.startsWith('Ann')) && namen.some(n => n.startsWith('Bob')) && namen.some(n => n.startsWith('Dee')))
  assert.ok(!namen.some(n => n.startsWith('Cy')))
  // The same keys as before for every row: no new label or field for the stopped player.
  const sleutels = body.rijen.map(r => Object.keys(r).sort().join(','))
  assert.equal(new Set(sleutels).size, 1)
  assert.ok(!JSON.stringify(body).includes('afgemeld') && !JSON.stringify(body).includes('@'))
  // The rule itself.
  const totalen = telPunten(staat.db.punten)
  assert.equal(inStand({ speler_id: 's1', uitnodiging_status: 'afgemeld' }, totalen), true)
  assert.equal(inStand({ speler_id: 's3', uitnodiging_status: 'afgemeld' }, totalen), false)
  assert.equal(inStand({ speler_id: 's5', uitnodiging_status: 'bevestigd' }, totalen), true)
  assert.equal(inStand({ speler_id: 's1', uitnodiging_status: 'uitgenodigd' }, totalen), false)
})

test('substitutes: a player who stopped in this competition is never offered and cannot be saved', async () => {
  data()
  await bevestig()
  // Stub the parts that need nested selects; the participant, stopped and in-round rules stay real.
  invallers.spelersInRonde = async () => new Set(['s2', 's4', 's6', 's7'])
  invallers.sportVanWedstrijd = async () => 'padel'
  invallers.laadNiveausMetProfiel = async (_admin, ids) => new Map(ids.map(id => [id, { profielId: null, niveau: null }]))
  niveauDeling.weergaveUit = async () => new Map()
  invallers.laadMatchContext = async () => ({
    groepId: U(50), wedstrijdId: W, rondeId: R2, clubId: C, rondeStatus: 'Open', groepStatus: null, gespeeld: false, setId: null, geplandeSpelers: [U(51), 's4', 's6', 's7'],
  })
  const res = await kandidatenRoute.GET(new Request(`https://comp.test/api/invallers/kandidaten?groep_id=${U(50)}&speler_id=${U(51)}`))
  const ids = (await res.json()).kandidaten.map(k => k.id)
  assert.ok(!ids.includes('s1'), 'Ann stopped')
  assert.ok(ids.includes('s3') && ids.includes('s5'), ids.join(','))
  assert.ok(!ids.includes('s2') && !ids.includes('s4'))
  // Saving Ann directly is refused.
  rij('spelers', 's1').id = U(61)
  staat.db.stop_verzoeken.find(v => v.id === V1).speler_id = U(61)
  const post = await invallerRoute.POST(new Request('https://comp.test/api/invallers', {
    method: 'POST', body: JSON.stringify({ groep_id: U(50), afwezige_speler_id: U(51), kandidaat_id: U(61) }),
  }))
  assert.equal(post.status, 422)
  assert.equal((await post.json()).code, 'is_gestopt')
  // A declined or withdrawn request does not exclude the player.
  staat.db.stop_verzoeken.find(v => v.id === V1).status = 'afgewezen'
  const weer = await kandidatenRoute.GET(new Request(`https://comp.test/api/invallers/kandidaten?groep_id=${U(50)}&speler_id=${U(51)}`))
  assert.ok((await weer.json()).kandidaten.some(k => k.id === U(61)))
  // Stopped = handled AND not bevestigd: Ann added back (bevestigd again) is no longer on the stopped list, and an
  // afgemeld player with a handled request is.
  staat.db.stop_verzoeken.find(v => v.id === V1).status = 'afgehandeld'
  const ann = staat.db.deelnames.find(d => d.id === 'd1')
  ann.speler_id = U(61)
  assert.equal(ann.uitnodiging_status, 'afgemeld')
  assert.deepEqual([...await invallers.gestopteSpelers(client, W)], [U(61)])
  ann.uitnodiging_status = 'bevestigd'
  assert.deepEqual([...await invallers.gestopteSpelers(client, W)], [])
  // As a participant she is still not a candidate, but for that reason (is_deelnemer), not as a stopped player.
  const deelnemer = await invallerRoute.POST(new Request('https://comp.test/api/invallers', {
    method: 'POST', body: JSON.stringify({ groep_id: U(50), afwezige_speler_id: U(51), kandidaat_id: U(61) }),
  }))
  assert.equal((await deelnemer.json()).code, 'is_deelnemer')
  ann.uitnodiging_status = 'afgemeld'
  // A database error on the stopped list: no list rather than a wrong one.
  staat.fout['select:stop_verzoeken'] = { code: 'XX000', message: 'boom' }
  assert.equal((await kandidatenRoute.GET(new Request(`https://comp.test/api/invallers/kandidaten?groep_id=${U(50)}&speler_id=${U(51)}`))).status, 500)
})

test('captain reminder: a captain who is no longer bevestigd gets none; the Initiator summary still lists the match', () => {
  const invoer = (deelnames) => ({
    vandaag: '2027-01-10', nu: '2027-01-10T06:30:00.000Z',
    clubs: [{ id: C, is_demo: false }],
    wedstrijden: [{ id: W, naam: 'Winter', status: 'Actief', club_id: C }],
    rondes: [{ id: R2, wedstrijd_id: W, ronde_nummer: 2, status: 'Open', start_datum: '2027-01-01', eind_datum: '2027-01-11' }],
    matches: [
      { id: 'g2', ronde_id: R2, baan_nummer: 1, status: null, captain_speler_id: 's1', heeft_games: false, teams: { team1: ['s1', 's4'], team2: ['s2', 's5'] }, invallers: [] },
      { id: 'g3', ronde_id: R2, baan_nummer: 2, status: null, captain_speler_id: 's2', heeft_games: false, teams: { team1: ['s2', 's4'], team2: ['s1', 's5'] }, invallers: [] },
    ],
    spelers: [
      { id: 's1', voornaam: 'Ann', achternaam: 'Lee', email: ANN, profiel_id: 'p1' },
      { id: 's2', voornaam: 'Bob', achternaam: 'Ray', email: BOB, profiel_id: 'p2' },
      { id: 's4', voornaam: 'Dee', achternaam: 'Fox', email: null, profiel_id: null },
      { id: 's5', voornaam: 'Eve', achternaam: 'Ash', email: null, profiel_id: null },
    ],
    reserveringen: [], herinneringen: [],
    ...(deelnames ? { deelnames } : {}),
  })
  const captains = plan => plan.mails.filter(m => m.type === 'captain_4d').map(m => m.captain.speler_id)
  // Without deelnames (as before) and with both confirmed: both captains.
  assert.deepEqual(captains(planHerinneringen(invoer())), ['s1', 's2'])
  const bevestigd = [{ wedstrijd_id: W, speler_id: 's1', uitnodiging_status: 'bevestigd' }, { wedstrijd_id: W, speler_id: 's2', uitnodiging_status: 'bevestigd' }]
  assert.deepEqual(captains(planHerinneringen(invoer(bevestigd))), ['s1', 's2'])
  // Ann stopped.
  const plan = planHerinneringen(invoer([{ ...bevestigd[0], uitnodiging_status: 'afgemeld' }, bevestigd[1]]))
  assert.deepEqual(captains(plan), ['s2'])
  const overslag = plan.overgeslagen.find(o => o.reden === 'captain_niet_deelnemer')
  assert.deepEqual([overslag.opslaan, overslag.sleutel.groep_id], [false, 'g2'])
  const samenvatting = plan.mails.find(m => m.type === 'initiator_2d')
  assert.deepEqual(samenvatting.rondes[0].matches.map(m => [m.match_nummer, m.captain_status]), [[1, 'niet_herinnerd'], [2, 'herinnering_gepland']])
  // Ann's participation in another competition does not count.
  assert.deepEqual(captains(planHerinneringen(invoer([{ wedstrijd_id: W2, speler_id: 's1', uitnodiging_status: 'afgemeld' }]))), ['s1', 's2'])
})

;(async () => {
  let mislukt = 0
  for (const [naam, fn] of tests) {
    try { await fn(); stil(`ok   ${naam}`) } catch (e) { mislukt++; stil(`FAIL ${naam}\n${e.stack}`) }
  }
  stil(`\n${tests.length - mislukt}/${tests.length} passed`)
  process.exit(mislukt ? 1 : 0)
})()
