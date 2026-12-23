// Tests for the court reservation reminder logic and mail templates, with fake data. No database, no mail.
// Run from the comp folder: node scripts/test-baan-herinneringen.cjs
// TypeScript is transpiled on the fly with the project's own typescript package; '@/...' resolves to src/.
const path = require('path'), fs = require('fs'), Module = require('module'), assert = require('assert')
const root = path.resolve(__dirname, '..')
const ts = require(path.join(root, 'node_modules/typescript'))
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'),
  { compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true } }).outputText, f)
const laad = Module._resolveFilename
Module._resolveFilename = function (n, ...r) { return laad.call(this, n.startsWith('@/') ? path.join(root, 'src', n.slice(2)) : n, ...r) }

const { planHerinneringen, markeerHerinnerd, dagenOver, claimUitkomst } = require(path.join(root, 'src/lib/baan-herinneringen.ts'))
const { captainHerinneringEmail, initiatorSamenvattingEmail, afzender, basisUrl, datumLang } = require(path.join(root, 'src/lib/herinnering-email.ts'))
const { escapeHtml } = require(path.join(root, 'src/lib/html.ts'))

const VANDAAG = '2027-01-10'
const NU = '2027-01-10T06:30:00.000Z'
const dag = (n) => new Date(Date.UTC(2027, 0, 10 + n)).toISOString().slice(0, 10)
const minutenGeleden = (n) => new Date(Date.parse(NU) - n * 60000).toISOString()

// A competition with one round ending `over` days from today and the given matches.
function data({ over = 2, rondeStatus = 'Open', start = null, wedstrijd = {}, club = {}, matches, spelers, reserveringen = [], herinneringen = [], extraRondes = [] } = {}) {
  const sp = (n, x = {}) => ({ id: 's' + n, voornaam: 'P' + n, achternaam: 'Test', email: `s${n}@x.be`, profiel_id: 'prof' + n, ...x })
  const m = (n, x = {}) => ({ id: 'g' + n, ronde_id: 'r1', baan_nummer: n, status: 'gepland', captain_speler_id: 's1', heeft_games: false,
    teams: { team1: ['s1', 's2'], team2: ['s3', 's4'] }, invallers: [], ...x })
  return {
    vandaag: VANDAAG, nu: NU,
    clubs: [{ id: 'c1', is_demo: false, ...club }],
    wedstrijden: [{ id: 'w1', naam: 'Winter <Cup>', status: 'Actief', club_id: 'c1', ...wedstrijd }],
    rondes: [{ id: 'r1', wedstrijd_id: 'w1', ronde_nummer: 3, status: rondeStatus, start_datum: start ?? dag(over - 6), eind_datum: dag(over) }, ...extraRondes],
    matches: (matches ?? [m(1)]).map((x) => (typeof x === 'number' ? m(x) : m(x.n, x))),
    spelers: spelers ?? [1, 2, 3, 4, 5].map((n) => sp(n)),
    reserveringen, herinneringen,
  }
}
const rij = (x) => ({ wedstrijd_id: 'w1', ronde_nummer: 3, match_nummer: 1, type: 'captain_4d', status: 'verstuurd', pogingen: 1, geclaimd_op: minutenGeleden(60), ...x })
const captains = (plan) => plan.mails.filter((m) => m.type === 'captain_4d')
const samenvattingen = (plan) => plan.mails.filter((m) => m.type === 'initiator_2d')
const redenen = (plan) => plan.overgeslagen.map((o) => `${o.reden}${o.type ? ':' + o.type : ''}${o.opslaan ? '!' : ''}`).sort()

const tests = {
  'days left: whole calendar days'() {
    assert.equal(dagenOver('2027-01-10', '2027-01-14'), 4)
    assert.equal(dagenOver('2027-03-27', '2027-03-28'), 1) // across the switch to summer time
    assert.equal(dagenOver('2027-01-10', null), null)
  },
  'window edges: 5, 4, 3, 2, 0 and -1 days left'() {
    const telling = (over) => { const p = planHerinneringen(data({ over })); return [captains(p).length, samenvattingen(p).length] }
    assert.deepEqual(telling(5), [0, 0])
    assert.deepEqual(telling(4), [1, 0])
    assert.deepEqual(telling(3), [1, 0])
    assert.deepEqual(telling(2), [1, 1])
    assert.deepEqual(telling(0), [1, 1])
    assert.deepEqual(telling(-1), [0, 0])
  },
  'a round shorter than 4 days, not started yet'() {
    const p = planHerinneringen(data({ over: 2, start: dag(1) })) // a 2-day round that starts tomorrow
    assert.equal(captains(p).length, 1)
    assert.equal(captains(p)[0].ronde.start_datum, dag(1))
  },
  'round and competition status'() {
    assert.equal(captains(planHerinneringen(data({ rondeStatus: 'Gepland' }))).length, 1, 'Gepland included')
    assert.equal(planHerinneringen(data({ rondeStatus: 'Afgesloten' })).mails.length, 0)
    assert.equal(planHerinneringen(data({ rondeStatus: 'Volledig' })).mails.length, 0, 'only Open and Gepland')
    assert.equal(planHerinneringen(data({ wedstrijd: { status: 'Concept' } })).mails.length, 0)
    assert.equal(planHerinneringen(data({ wedstrijd: { status: 'Afgesloten' } })).mails.length, 0)
  },
  'reservations and results'() {
    const p = planHerinneringen(data({
      matches: [1, 2, 3, { n: 4, heeft_games: true }, { n: 5, status: 'niet_gespeeld' }, { n: 6, status: null }],
      reserveringen: [{ groep_id: 'g2', status: 'gereserveerd' }, { groep_id: 'g3', status: 'geannuleerd' }],
    }))
    assert.deepEqual(captains(p).map((m) => m.match_nummer), [1, 3, 6], 'reserved, played and outcome matches skipped; cancelled counts as none')
    assert.deepEqual(samenvattingen(p)[0].rondes[0].matches.map((m) => m.match_nummer), [1, 3, 6])
  },
  'captain without e-mail, without profile, no captain'() {
    const p = planHerinneringen(data({
      matches: [{ n: 1, captain_speler_id: 's1' }, { n: 2, captain_speler_id: 's2' }, { n: 3, captain_speler_id: 's3' }, { n: 4, captain_speler_id: null }, { n: 5, captain_speler_id: 's9' }],
      spelers: [
        { id: 's1', voornaam: 'Ann', achternaam: 'Test', email: ' ANN@X.BE ', profiel_id: 'p1' },
        { id: 's2', voornaam: 'Bob', achternaam: 'Test', email: null, profiel_id: 'p2' },
        { id: 's3', voornaam: 'Cas', achternaam: 'Test', email: 'cas@x.be', profiel_id: null },
        { id: 's4', voornaam: 'Dee', achternaam: 'Test', email: 'not-an-address', profiel_id: 'p4' },
      ],
    }))
    assert.deepEqual(captains(p).map((m) => [m.match_nummer, m.captain.email, m.captain.heeft_profiel]), [[1, 'ann@x.be', true], [3, 'cas@x.be', false]])
    assert.deepEqual(redenen(p), ['geen_captain:captain_4d!', 'geen_captain:captain_4d!', 'geen_email:captain_4d!'])
    const lijst = samenvattingen(p)[0].rondes[0].matches.map((m) => [m.match_nummer, m.captain_status, m.captain_naam, m.captain_heeft_profiel])
    assert.deepEqual(lijst, [[1, 'herinnering_gepland', 'Ann Test', true], [2, 'geen_email', 'Bob Test', true], [3, 'herinnering_gepland', 'Cas Test', false], [4, 'geen_captain', null, false], [5, 'geen_captain', null, false]])
    const opgeslagen = p.overgeslagen.find((o) => o.reden === 'geen_email')
    assert.deepEqual(opgeslagen.sleutel, { wedstrijd_id: 'w1', ronde_id: 'r1', groep_id: 'g2', ronde_nummer: 3, match_nummer: 2, type: 'captain_4d' })
    assert.equal(opgeslagen.poging, 1)
  },
  'already handled rows'() {
    const p = planHerinneringen(data({
      over: 1,
      matches: [1, 2, 3, 4, 5, 6, 7],
      herinneringen: [
        rij({ match_nummer: 1, status: 'verstuurd' }),
        rij({ match_nummer: 2, status: 'mislukt', pogingen: 2 }),
        rij({ match_nummer: 3, status: 'mislukt', pogingen: 3 }),
        rij({ match_nummer: 4, status: 'bezig', geclaimd_op: minutenGeleden(10) }),
        rij({ match_nummer: 5, status: 'bezig', geclaimd_op: minutenGeleden(31), pogingen: 1 }),
        rij({ match_nummer: 6, status: 'overgeslagen' }),
        rij({ match_nummer: 7, type: 'initiator_2d', status: 'verstuurd' }),
        rij({ match_nummer: 1, ronde_nummer: 2 }), // another round: no effect
      ],
    }))
    assert.deepEqual(captains(p).map((m) => [m.match_nummer, m.poging]), [[2, 3], [5, 2], [7, 1]])
    assert.deepEqual(redenen(p), ['al_overgeslagen:captain_4d', 'al_verstuurd:captain_4d', 'al_verstuurd:initiator_2d', 'bezig:captain_4d', 'max_pogingen:captain_4d'])
    const lijst = samenvattingen(p)[0].rondes[0].matches.map((m) => [m.match_nummer, m.captain_status])
    assert.deepEqual(lijst, [[1, 'herinnerd'], [2, 'herinnering_gepland'], [3, 'niet_herinnerd'], [4, 'niet_herinnerd'], [5, 'herinnering_gepland'], [6, 'niet_herinnerd']], 'match 7 already in an earlier summary')
    assert.deepEqual(claimUitkomst(rij({ status: 'bezig', geclaimd_op: 'garbage' }), NU), { claimbaar: true, poging: 2 })
  },
  'a saved no-email skip is not saved again'() {
    const p = planHerinneringen(data({ matches: [{ n: 1, captain_speler_id: null }], herinneringen: [rij({ status: 'overgeslagen' })] }))
    assert.deepEqual(redenen(p), ['al_overgeslagen:captain_4d'])
    assert.equal(samenvattingen(p)[0].rondes[0].matches[0].captain_status, 'geen_captain')
  },
  'demo club and test competitions are skipped, not saved'() {
    assert.deepEqual(redenen(planHerinneringen(data({ club: { is_demo: true } }))), ['demo'])
    assert.deepEqual(redenen(planHerinneringen(data({ wedstrijd: { naam: 'DEMO Competition' } }))), ['demo'])
    assert.deepEqual(redenen(planHerinneringen(data({ wedstrijd: { naam: 'Test league' } }))), ['test'])
    for (const p of [data({ club: { is_demo: true } }), data({ wedstrijd: { naam: 'test' } })]) {
      const plan = planHerinneringen(p)
      assert.equal(plan.mails.length, 0); assert.ok(plan.overgeslagen.every((o) => !o.opslaan))
    }
  },
  'ook_test plans demo and test competitions (dry run only)'() {
    assert.equal(captains(planHerinneringen({ ...data({ club: { is_demo: true }, wedstrijd: { naam: 'Test league' } }), ook_test: true })).length, 1)
  },
  'regenerated schedule: new groep ids with the same numbers are not reminded again'() {
    // The reminders were sent for the old schedule (old groep ids). After regenerating, the matches have new ids
    // but the same competition, round number and match number, which is the unique key of baan_herinneringen.
    const p = planHerinneringen(data({
      over: 1,
      matches: [{ n: 1, id: 'nieuw-g1' }, { n: 2, id: 'nieuw-g2' }],
      herinneringen: [rij({ match_nummer: 1 }), rij({ match_nummer: 1, type: 'initiator_2d' }), rij({ match_nummer: 2, type: 'initiator_2d', status: 'overgeslagen' })],
    }))
    assert.deepEqual(captains(p).map((m) => [m.match_nummer, m.sleutel.groep_id]), [[2, 'nieuw-g2']], 'only the match without a sent reminder')
    assert.equal(samenvattingen(p).length, 0, 'both matches were already in a summary or skipped')
    assert.deepEqual(redenen(p), ['al_overgeslagen:initiator_2d', 'al_verstuurd:captain_4d', 'al_verstuurd:initiator_2d'])
  },
  'one summary per competition, grouped by round'() {
    const d = data({ over: 2, matches: [1, { n: 2, ronde_id: 'r2' }, { n: 1, id: 'g9', ronde_id: 'r2' }] })
    d.rondes.push({ id: 'r2', wedstrijd_id: 'w1', ronde_nummer: 4, status: 'Gepland', start_datum: dag(-1), eind_datum: dag(0) })
    const s = samenvattingen(planHerinneringen(d))
    assert.equal(s.length, 1)
    assert.deepEqual(s[0].rondes.map((r) => [r.nummer, r.matches.map((m) => m.match_nummer)]), [[3, [1]], [4, [1, 2]]])
  },
  'substitute shown in the teams'() {
    const p = planHerinneringen(data({ matches: [{ n: 1, invallers: [{ speler_id: 's5', vervangt_speler_id: 's4' }] }] }))
    assert.deepEqual(captains(p)[0].teams, { team1: ['P1 Test', 'P2 Test'], team2: ['P3 Test', 'P5 Test'] })
  },
  'markeerHerinnerd'() {
    const s = samenvattingen(planHerinneringen(data({ matches: [1, 2] })))[0]
    const na = markeerHerinnerd(s, ['g2'])
    assert.deepEqual(na.rondes[0].matches.map((m) => m.captain_status), ['niet_herinnerd', 'herinnerd'])
    assert.equal(s.rondes[0].matches[0].captain_status, 'herinnering_gepland', 'input unchanged')
  },
  'captain mail'() {
    const [mail] = captains(planHerinneringen(data({ over: 4, start: '2027-01-08' })))
    const { subject, html } = captainHerinneringEmail(mail, { homeUrl: 'https://racketcomp.eu', initiatorNaam: 'Ivy <Init>' })
    assert.equal(subject, 'Court reservation needed: Winter <Cup>, round 3')
    for (const deel of ['<p>Hi P1,</p>', 'captain of match 1 in <strong>Winter &lt;Cup&gt;</strong>, round 3 (Fri 8 Jan 2027 - Thu 14 Jan 2027).',
      '<strong>no court reservation yet</strong>', 'The round ends on Thu 14 Jan 2027.', 'Teams: P1 Test &amp; P2 Test vs P3 Test &amp; P4 Test',
      '<a href="https://racketcomp.eu/profiel">My matches</a>', 'Your fellow players then get an e-mail automatically.', 'Use "Report a problem" in My matches.', 'The RacketComp team']) {
      assert.ok(html.includes(deel), deel)
    }
    assert.ok(!html.includes('@') && !html.includes('Ivy'), 'no addresses; no Initiator name in the normal text')
    const zonder = captainHerinneringEmail({ ...mail, captain: { ...mail.captain, heeft_profiel: false } }, { homeUrl: 'https://racketcomp.eu', initiatorNaam: 'Ivy <Init>' }).html
    assert.ok(zonder.includes("You don't have a RacketComp account, so you can't enter the reservation in the app. Please book a court and tell the Initiator, Ivy &lt;Init&gt;.") && !zonder.includes('/profiel') && !zonder.includes('Report a problem'))
    assert.ok(captainHerinneringEmail({ ...mail, captain: { ...mail.captain, heeft_profiel: false } }, { homeUrl: null, initiatorNaam: null }).html.includes('tell the Initiator.</p>'))
    assert.ok(captainHerinneringEmail(mail, { homeUrl: null, initiatorNaam: null }).html.includes('My matches on your RacketComp profile') )
  },
  'Initiator summary mail'() {
    const d = data({
      over: 1, matches: [1, { n: 2, captain_speler_id: 's2' }, { n: 3, captain_speler_id: 's3' }, { n: 4, captain_speler_id: null }],
      spelers: [
        { id: 's1', voornaam: 'Ann', achternaam: 'Test', email: 'ann@x.be', profiel_id: 'p1' },
        { id: 's2', voornaam: 'Bob', achternaam: 'Test', email: '', profiel_id: 'p2' },
        { id: 's3', voornaam: 'Cas', achternaam: '<Smith>', email: 'cas@x.be', profiel_id: null },
      ],
    })
    const s = markeerHerinnerd(samenvattingen(planHerinneringen(d))[0], ['g1'])
    const { subject, html } = initiatorSamenvattingEmail(s, { appUrl: 'https://comp.racketcomp.eu', naam: 'Ivy' })
    assert.equal(subject, '4 matches without a court reservation: Winter <Cup>')
    for (const deel of ['<p>Hi Ivy,</p>', 'These matches in <strong>Winter &lt;Cup&gt;</strong> still have no court reservation:',
      '<strong>Round 3</strong> (ends Mon 11 Jan 2027) &ndash; <a href="https://comp.racketcomp.eu/beheer/wedstrijden/w1/rondes/r1">Open round 3</a>',
      '&bull; Match 1 &middot; Captain: Ann Test &middot; Captain reminded',
      '&bull; Match 2 &middot; Captain: Bob Test &middot; Captain could not be e-mailed',
      '&bull; Match 3 &middot; Captain: Cas &lt;Smith&gt; (no RacketComp profile: cannot enter it in the app)<br />',
      '&bull; Match 4 &middot; No captain', 'marked "Captain reminded" got a reminder e-mail.']) {
      assert.ok(html.includes(deel), deel)
    }
    assert.ok(!html.includes('@'))
    const geen = initiatorSamenvattingEmail(markeerHerinnerd(samenvattingen(planHerinneringen(d))[0], []), { appUrl: null, naam: null })
    assert.ok(!geen.html.includes('Captain reminded') && !geen.html.includes('<a ') && geen.html.startsWith('<p>Hi,</p>'))
    const een = initiatorSamenvattingEmail({ ...s, rondes: [{ ...s.rondes[0], matches: [s.rondes[0].matches[0]] }] }, { appUrl: null, naam: null })
    assert.equal(een.subject, '1 match without a court reservation: Winter <Cup>'); assert.ok(een.html.includes('This match in') && een.html.includes('still has no'))
  },
  'helpers'() {
    const oud = process.env.RESEND_FROM_EMAIL
    delete process.env.RESEND_FROM_EMAIL; assert.equal(afzender(), 'noreply@pickmynumbers.eu')
    process.env.RESEND_FROM_EMAIL = ' club@example.org '; assert.equal(afzender(), 'club@example.org')
    if (oud === undefined) delete process.env.RESEND_FROM_EMAIL; else process.env.RESEND_FROM_EMAIL = oud
    assert.equal(basisUrl('https://x.eu//'), 'https://x.eu'); assert.equal(basisUrl('javascript:alert(1)'), null); assert.equal(basisUrl(undefined), null)
    assert.equal(datumLang('2026-12-31'), 'Thu 31 Dec 2026')
    assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
  },
}

let fouten = 0
for (const [naam, test] of Object.entries(tests)) {
  try { test(); console.log('PASS', naam) } catch (e) { fouten++; console.log('FAIL', naam, '\n ', e.message.split('\n').slice(0, 8).join('\n  ')) }
}
console.log(fouten ? `${fouten} failed` : 'All tests passed')
process.exit(fouten ? 1 : 0)
