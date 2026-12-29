'use client'

import React, { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useParams } from 'next/navigation'
import { useDemo } from '@/lib/useDemo'
import TenantNav from '@/components/TenantNav'
import { useTenantContext } from '@/lib/TenantContext'
import { captainTekst, formatDatum,heeftUitkomst, isUitkomst, kanUitslagenInvoeren, laadMatches, periode, rondeStatusLabel, teamsTekst, uitkomstLabel, type MatchInfo, type Uitkomst } from '@/lib/ronde-weergave'
import { STANDAARD_FORFAIT_GAMES } from '@/lib/wedstrijd-instellingen'
import InvallerBeheer from '@/components/InvallerBeheer'
import Bevestiging from '@/components/Bevestiging'
import { CompetitieNaam } from '@/components/TestBadge'
import BaanReservering, { type LocatieKeuze } from '@/components/BaanReservering'
import type { Baanreservering } from '@/lib/baanreservering'
import ActieNodig, { CaptainLink, MatchActies, captainVastVan, heeftEigenCaptainKnop, type CaptainStatus } from '@/components/ActieNodig'
import { laadCaptainKeuze, laadOpenProblemen, type OpenProbleem } from '@/lib/problemen-weergave'
import { laadStopSpelers, type StopSpeler } from '@/lib/stop-verzoeken-weergave'
import { useDoelFlits } from '@/lib/useDoelFlits'

interface RondeInfo { id: string; wedstrijd_id: string; ronde_nummer: number; status: string; start_datum: string | null; eind_datum: string | null }
interface VolgendeRonde { id: string; status: string; heeftUitslagen: boolean }

const MAX_GAMES = 99

// What the match form submits: the chosen outcome and its fields (as typed).
interface UitkomstInvoer { uitkomst: Uitkomst; g1: string; g2: string; forfait: string; afwezige: string }

// Parses a games input: null for empty, NaN when not a whole number between 0 and 99.
function leesGames(waarde: string): number | null {
  const tekst = waarde.trim()
  if (tekst === '') return null
  if (!/^\d+$/.test(tekst)) return NaN
  const getal = Number(tekst)
  return getal <= MAX_GAMES ? getal : NaN
}

export default function RondeUitslagPage() {
  const [ronde, setRonde] = useState<RondeInfo | null>(null)
  const [matches, setMatches] = useState<MatchInfo[]>([])
  const [ingevoerdDoor, setIngevoerdDoor] = useState<string | null>(null)
  const [forfaitGames, setForfaitGames] = useState(STANDAARD_FORFAIT_GAMES)
  // Total games per match; null for a legacy competition (no total, scores are free).
  const [totaalGames, setTotaalGames] = useState<number | null>(null)
  const [laden, setLaden] = useState(true)
  const [laadFout, setLaadFout] = useState('')
  // A short yellow highlight on the target of a #match-, #invaller- or #uitkomst- link, once the matches are shown.
  useDoelFlits(!laden)
  const [opslaan, setOpslaan] = useState<string | null>(null)
  const [meldingen, setMeldingen] = useState<Record<string, { ok: boolean; tekst: string }>>({})
  const [volgende, setVolgende] = useState<VolgendeRonde | null>(null)
  const [rondeBezig, setRondeBezig] = useState(false)
  const [rondeMelding, setRondeMelding] = useState<{ ok: boolean; tekst: string } | null>(null)
  const [wedstrijdNaam, setWedstrijdNaam] = useState('')
  // Open 'Close round' confirmation with the number of matches without results (counted when it opens).
  // stopper: the round still has a match with a player who asked to leave or stopped (closing gives the others 0).
  const [sluitVraag, setSluitVraag] = useState<{ zonderUitslag: number; stopper: boolean } | null>(null)
  // Players who asked to leave or stopped, with only their remaining matches in this round (no reason).
  const [stopSpelers, setStopSpelers] = useState<StopSpeler[]>([])
  // Court reservations per match (groep id) and the organization's locations for the reservation form.
  const [reserveringen, setReserveringen] = useState<Record<string, Baanreservering>>({})
  const [locaties, setLocaties] = useState<LocatieKeuze[]>([])
  // Open court problems of this round per match (groep id), and whether each match's captain is absent or replaced.
  const [problemen, setProblemen] = useState<Record<string, OpenProbleem>>({})
  const [captainStatus, setCaptainStatus] = useState<Record<string, CaptainStatus>>({})
  // The match (groep id) whose captain picker is open, or null; opened from the Captain line or a problem block.
  const [captainKiezen, setCaptainKiezen] = useState<string | null>(null)
  const [wedstrijdStatus, setWedstrijdStatus] = useState<string | null>(null)
  // Only the latest captain status load may set the state.
  const captainVerzoek = useRef(0)
  const params = useParams()
  const supabase = createClient()
  const { primaryColor, secondaryColor } = useTenantContext()
  const { isDemo } = useDemo()
  const rondeId = params.rondeId as string

  useEffect(() => { laadData(); laadInvoerder(); laadReserveringen(); laadLocaties(); laadProblemen() }, [])

  async function laadStop() {
    const lijst = await laadStopSpelers(params.id as string, rondeId)
    setStopSpelers(lijst)
    return lijst
  }

  async function laadProblemen() {
    const open = await laadOpenProblemen(params.id as string)
    if (!open) return // the match blocks then show no problems; the actions report their own errors
    const perGroep: Record<string, OpenProbleem> = {}
    for (const p of open) if (p.ronde_id === rondeId) perGroep[p.groep_id] = p
    setProblemen(perGroep)
  }

  // One small request per match; a match whose status could not be loaded shows no captain hint.
  async function laadCaptainStatussen(lijst: MatchInfo[]) {
    const verzoek = ++captainVerzoek.current
    const keuzes = await Promise.all(lijst.map(m => laadCaptainKeuze(params.id as string, m.id)))
    const perGroep: Record<string, CaptainStatus> = {}
    lijst.forEach((m, i) => {
      const k = keuzes[i]
      if (k) perGroep[m.id] = { afwezig: k.captain_afwezig, heeftInvaller: k.captain_heeft_invaller }
    })
    if (verzoek === captainVerzoek.current) setCaptainStatus(perGroep)
  }

  async function laadReserveringen() {
    try {
      const response = await fetch(`/api/wedstrijden/${params.id}/reserveringen`, { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      const perGroep: Record<string, Baanreservering> = {}
      for (const r of (Array.isArray(data.reserveringen) ? data.reserveringen : []) as Baanreservering[]) perGroep[r.groep_id] = r
      setReserveringen(perGroep)
    } catch { /* the block then shows 'Not reserved'; saving reports its own errors */ }
  }

  async function laadLocaties() {
    try {
      const response = await fetch('/api/locaties', { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      setLocaties((Array.isArray(data.locaties) ? data.locaties : []).map((l: LocatieKeuze) => ({ id: l.id, naam: l.naam })))
    } catch { /* without locations the form offers only 'Other (type a name)' */ }
  }

  async function laadData() {
    // The stop blocks follow every reload (a substitute, a result or a captain change can end them).
    void laadStop()
    const { data: rondeData, error } = await supabase
      .from('rondes')
      .select('id, wedstrijd_id, ronde_nummer, status, start_datum, eind_datum, wedstrijden(naam, status, forfait_games, games_per_wedstrijd)')
      .eq('id', rondeId)
      .single()
    if (error || !rondeData) { setLaadFout('Could not load this round.'); setLaden(false); return }
    // The competition's forfeit games come along in the same query (embedded wedstrijden row).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const wedstrijd: any = Array.isArray(rondeData.wedstrijden) ? rondeData.wedstrijden[0] : rondeData.wedstrijden
    setForfaitGames(wedstrijd?.forfait_games ?? STANDAARD_FORFAIT_GAMES)
    setWedstrijdNaam(wedstrijd?.naam ?? '')
    setWedstrijdStatus(wedstrijd?.status ?? null)
    setTotaalGames(typeof wedstrijd?.games_per_wedstrijd === 'number' ? wedstrijd.games_per_wedstrijd : null)
    setRonde(rondeData)
    const { matches: geladen, fout } = await laadMatches(supabase, [rondeId])
    if (fout) setLaadFout('Could not load the matches.')
    setMatches(geladen)
    void laadCaptainStatussen(geladen)
    setVolgende(await laadVolgendeRonde(rondeData))
    setLaden(false)
  }

  // The next round of the same competition, and whether any of its matches has a result.
  async function laadVolgendeRonde(huidig: RondeInfo): Promise<VolgendeRonde | null> {
    const { data } = await supabase
      .from('rondes')
      .select('id, status')
      .eq('wedstrijd_id', huidig.wedstrijd_id)
      .eq('ronde_nummer', huidig.ronde_nummer + 1)
      .maybeSingle()
    if (!data) return null
    const { matches: volgendeMatches } = await laadMatches(supabase, [data.id])
    return { id: data.id, status: data.status, heeftUitslagen: volgendeMatches.some(heeftUitkomst) }
  }

  // Opens the next round when it is still 'Gepland'. Never closes or changes an opened round.
  async function openVolgendeRonde(huidig: RondeInfo): Promise<string | null> {
    const { error } = await supabase
      .from('rondes')
      .update({ status: 'Open', gestart_op: new Date().toISOString() })
      .eq('wedstrijd_id', huidig.wedstrijd_id)
      .eq('ronde_nummer', huidig.ronde_nummer + 1)
      .eq('status', 'Gepland')
    return error ? `The next round could not be opened: ${error.message}` : null
  }

  // sets.ingevoerd_door references gebruikers(id); fill it when the current user has such a row.
  async function laadInvoerder() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data } = await supabase.from('gebruikers').select('id').eq('auth_id', user.id).maybeSingle()
    setIngevoerdDoor(data?.id ?? null)
  }

  // Complete when every match of the round has a result; back to Open when one is missing.
  // Only switches between 'Open' and 'Volledig'; a round is never closed automatically.
  async function werkRondeStatusBij() {
    const { data: huidig } = await supabase.from('rondes').select('status').eq('id', rondeId).single()
    if (!huidig || (huidig.status !== 'Open' && huidig.status !== 'Volledig')) return null
    const { matches: actueel, fout } = await laadMatches(supabase, [rondeId])
    if (fout || actueel.length === 0) return 'Could not check whether the round is complete.'
    const compleet = actueel.every(heeftUitkomst)
    const nieuweStatus = compleet ? 'Volledig' : 'Open'
    if (nieuweStatus === huidig.status) return null
    const { error } = await supabase.from('rondes').update({ status: nieuweStatus }).eq('id', rondeId)
    if (error) return `Result saved, but the round status could not be updated: ${error.message}`
    // A complete round opens the next one. Clearing a result later does not close the next round again.
    if (nieuweStatus === 'Volledig' && ronde) return openVolgendeRonde(ronde)
    return null
  }

  // Step 1: count the matches without results now, then show the inline confirmation.
  async function vraagSluitRonde() {
    if (isDemo || !ronde || (ronde.status !== 'Open' && ronde.status !== 'Volledig')) return
    setRondeMelding(null)
    const { matches: actueel, fout } = await laadMatches(supabase, [rondeId])
    if (fout) { setRondeMelding({ ok: false, tekst: 'Could not load the matches.' }); return }
    const stop = await laadStop()
    setSluitVraag({ zonderUitslag: actueel.filter(m => m.uitslag && !heeftUitkomst(m)).length, stopper: stop.length > 0 })
  }

  // Step 2 (after Confirm): the matches are counted again, so a result entered in between is kept.
  async function sluitRonde() {
    setSluitVraag(null)
    if (isDemo || !ronde || (ronde.status !== 'Open' && ronde.status !== 'Volledig')) return
    const { matches: actueel, fout } = await laadMatches(supabase, [rondeId])
    if (fout) { setRondeMelding({ ok: false, tekst: 'Could not load the matches.' }); return }
    const zonderUitslag = actueel.filter(m => m.uitslag && !heeftUitkomst(m))

    setRondeBezig(true); setRondeMelding(null)
    const nu = new Date().toISOString()
    let foutTekst: string | null = null

    if (zonderUitslag.length > 0) {
      const { error: uitslagFout } = await supabase
        .from('sets')
        .update({ games_team1: 0, games_team2: 0, ingevoerd_op: nu, ingevoerd_door: ingevoerdDoor })
        .in('id', zonderUitslag.map(m => m.uitslag!.id))
      if (uitslagFout) foutTekst = `Could not close the open matches: ${uitslagFout.message}`
      else {
        const { error: groepFout } = await supabase
          .from('groepen')
          .update({ status: 'niet_gespeeld' })
          .in('id', zonderUitslag.map(m => m.id))
        if (groepFout) foutTekst = `Could not mark the open matches as not played: ${groepFout.message}`
      }
    }

    if (!foutTekst) {
      const { error: rondeFout } = await supabase
        .from('rondes')
        .update({ status: 'Afgesloten', afgesloten_op: nu })
        .eq('id', rondeId)
      if (rondeFout) foutTekst = `Could not close the round: ${rondeFout.message}`
      else foutTekst = await openVolgendeRonde(ronde)
    }

    setRondeMelding(foutTekst ? { ok: false, tekst: foutTekst } : { ok: true, tekst: 'Round closed.' })
    setRondeBezig(false)
    await laadData()
  }

  async function heropenRonde() {
    if (isDemo || !ronde || ronde.status !== 'Afgesloten') return
    setRondeBezig(true); setRondeMelding(null)
    // Check again: reopening is only allowed while the next round has no results.
    const actueleVolgende = await laadVolgendeRonde(ronde)
    if (actueleVolgende?.heeftUitslagen) {
      setRondeMelding({ ok: false, tekst: 'This round cannot be reopened because the next round already has results.' })
      setRondeBezig(false)
      await laadData()
      return
    }
    const { matches: actueel, fout } = await laadMatches(supabase, [rondeId])
    if (fout || actueel.length === 0) {
      setRondeMelding({ ok: false, tekst: 'Could not load the matches.' })
      setRondeBezig(false)
      return
    }
    // 'niet_gespeeld' matches keep their 0 - 0 (both teams absent) and count as having a result, so they can be edited.
    const nieuweStatus = actueel.every(heeftUitkomst) ? 'Volledig' : 'Open'
    const { error } = await supabase
      .from('rondes')
      .update({ status: nieuweStatus, afgesloten_op: null })
      .eq('id', rondeId)
    setRondeMelding(error ? { ok: false, tekst: `Could not reopen the round: ${error.message}` } : { ok: true, tekst: 'Round reopened.' })
    setRondeBezig(false)
    await laadData()
  }

  async function slaUitkomstOp(match: MatchInfo, invoer: UitkomstInvoer) {
    if (isDemo || !match.uitslag) return
    const meld = (ok: boolean, tekst: string) => setMeldingen(prev => ({ ...prev, [match.id]: { ok, tekst } }))
    const nu = new Date().toISOString()
    const metInvoerder = (games_team1: number, games_team2: number) => ({ games_team1, games_team2, ingevoerd_op: nu, ingevoerd_door: ingevoerdDoor })

    // Work out the set row, the match status and the absent player for the chosen outcome.
    let setRij: Record<string, unknown>
    let groepStatus: string
    let afwezige: string | null = null
    let okTekst: string

    if (invoer.uitkomst === 'gespeeld') {
      const g1 = leesGames(invoer.g1)
      const g2 = leesGames(invoer.g2)
      const wissen = g1 === null && g2 === null
      if (!wissen && (g1 === null || g2 === null)) { meld(false, 'Enter games for both teams, or leave both empty to clear the result.'); return }
      if (Number.isNaN(g1) || Number.isNaN(g2)) { meld(false, `Games must be whole numbers from 0 to ${MAX_GAMES}.`); return }
      setRij = wissen ? { games_team1: null, games_team2: null, ingevoerd_op: null, ingevoerd_door: null } : metInvoerder(g1!, g2!)
      groepStatus = wissen ? 'gepland' : 'gespeeld'
      okTekst = wissen ? 'Result cleared.' : 'Result saved.'
    } else if (invoer.uitkomst === 'niet_gespeeld') {
      setRij = metInvoerder(0, 0)
      groepStatus = 'niet_gespeeld'
      okTekst = 'Saved: both teams absent.'
    } else {
      const f = leesGames(invoer.forfait)
      if (f === null || Number.isNaN(f)) { meld(false, `${invoer.uitkomst === 'speler_afwezig' ? 'Games for the other players' : 'Games for the other team'} must be a whole number from 0 to ${MAX_GAMES}.`); return }
      if (invoer.uitkomst === 'forfait_team1') { setRij = metInvoerder(0, f); okTekst = 'Saved: team 1 forfait.' }
      else if (invoer.uitkomst === 'forfait_team2') { setRij = metInvoerder(f, 0); okTekst = 'Saved: team 2 forfait.' }
      else {
        const u = match.uitslag
        const vier = [u.team1_speler1_id, u.team1_speler2_id, u.team2_speler1_id, u.team2_speler2_id]
        if (!vier.includes(invoer.afwezige)) { meld(false, 'Choose the player who was absent.'); return }
        afwezige = invoer.afwezige
        setRij = metInvoerder(f, f)
        okTekst = 'Saved: player absent, no substitute.'
      }
      groepStatus = invoer.uitkomst
    }

    setOpslaan(match.id)
    const { error: uitslagFout } = await supabase.from('sets').update(setRij).eq('id', match.uitslag.id)
    if (uitslagFout) {
      meld(false, `Could not save the result: ${uitslagFout.message}`)
      setOpslaan(null)
      return
    }

    // groep_spelers.afwezig: only the chosen player for 'Player absent, no substitute'; cleared for every other outcome.
    let afwezigFout = (await supabase.from('groep_spelers').update({ afwezig: false }).eq('groep_id', match.id)).error
    if (!afwezigFout && afwezige) {
      afwezigFout = (await supabase.from('groep_spelers').update({ afwezig: true }).eq('groep_id', match.id).eq('speler_id', afwezige)).error
    }

    const { error: groepFout } = await supabase.from('groepen').update({ status: groepStatus }).eq('id', match.id)
    const statusFout = await werkRondeStatusBij()

    if (groepFout) meld(false, `Result saved, but the match status could not be updated: ${groepFout.message}`)
    else if (afwezigFout) meld(false, `Result saved, but the absent player could not be updated: ${afwezigFout.message}`)
    else if (statusFout) meld(false, statusFout)
    else meld(true, okTekst)

    setOpslaan(null)
    await laadData()
  }

  if (laden) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
      <div style={{ color: secondaryColor }}>Loading...</div>
    </div>
  )

  const invoerOpen = ronde?.status === 'Open' || ronde?.status === 'Volledig'
  const bewerkbaar = kanUitslagenInvoeren(ronde?.status, isDemo)
  const kanHeropenen = ronde?.status === 'Afgesloten' && !volgende?.heeftUitslagen
  const knopStijl = { background: 'transparent', color: '#ffffff', padding: '6px 14px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.4)', fontWeight: 600, fontSize: '12px' }

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      <TenantNav back={{ href: `/beheer/wedstrijden/${params.id}/schema`, label: 'Schedule' }} />


      <div style={{ background: primaryColor, padding: '32px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto' }}>
          <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}><CompetitieNaam naam={wedstrijdNaam} /></p>
          <h1 style={{ color: '#ffffff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: '0 0 8px 0' }}>
            Round {ronde?.ronde_nummer ?? ''} — {bewerkbaar ? 'Enter results' : 'View results'}
          </h1>
          {ronde && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
              <span style={{ color: 'rgba(255,255,255,0.75)', fontSize: '14px' }}>{periode(ronde.start_datum, ronde.eind_datum)}</span>
              <span style={{ background: 'rgba(255,255,255,0.12)', color: '#ffffff', padding: '3px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 600 }}>{rondeStatusLabel(ronde.status)}</span>
              {!isDemo && invoerOpen && (
                <button type="button" onClick={vraagSluitRonde} disabled={rondeBezig || sluitVraag !== null} style={{ ...knopStijl, cursor: 'pointer' }}>
                  {rondeBezig ? 'Closing...' : 'Close round'}
                </button>
              )}
              {!isDemo && ronde.status === 'Afgesloten' && (
                <button type="button" onClick={heropenRonde} disabled={rondeBezig || !kanHeropenen} style={{ ...knopStijl, cursor: kanHeropenen ? 'pointer' : 'not-allowed', opacity: kanHeropenen ? 1 : 0.6 }}>
                  {rondeBezig ? 'Reopening...' : 'Reopen round'}
                </button>
              )}
            </div>
          )}
          {ronde && sluitVraag && (
            <Bevestiging
              vraag={`Close Round ${ronde.ronde_nummer}?`}
              competitie={wedstrijdNaam}
              details={<>
                {sluitVraag.stopper && (
                  <strong style={{ display: 'block', marginBottom: '4px' }}>This round still has a match with a stopped player. Closing it gives the other players 0. Arrange a substitute or mark the player absent first.</strong>
                )}
                {sluitVraag.zonderUitslag === 0
                  ? 'All matches have results. The round is closed and the next round opens.'
                  : `${sluitVraag.zonderUitslag} ${sluitVraag.zonderUitslag === 1 ? 'match' : 'matches'} without results will be closed as both teams absent, with 0 points for all four players. The next round opens.`}
              </>}
              bevestigTekst={sluitVraag.stopper ? 'Close anyway' : 'Confirm'}
              bezig={rondeBezig}
              gevaarlijk={sluitVraag.zonderUitslag > 0 || sluitVraag.stopper}
              onBevestig={sluitRonde}
              onAnnuleer={() => setSluitVraag(null)}
            />
          )}
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '32px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {laadFout && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '12px 16px', color: '#DC2626', fontSize: '14px' }}>⚠ {laadFout}</div>
        )}
        {ronde?.status === 'Gepland' && (
          <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '12px 16px', color: '#1E40AF', fontSize: '14px', fontWeight: 600 }}>
            {ronde.ronde_nummer === 1
              ? `This round opens on ${formatDatum(ronde.start_datum)}.`
              : 'This round opens when the previous round is complete.'}
          </div>
        )}
        {ronde?.status === 'Afgesloten' && (
          <div style={{ background: '#F1F5F9', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px 16px', color: '#475569', fontSize: '14px', fontWeight: 600 }}>
            This round is closed. Results can no longer be changed.
            {!isDemo && !kanHeropenen && ' It cannot be reopened because the next round already has results.'}
          </div>
        )}
        {rondeMelding && (
          <div role="status" style={{ background: rondeMelding.ok ? '#DCFCE7' : '#FEF2F2', border: `1px solid ${rondeMelding.ok ? '#BBF7D0' : '#FECACA'}`, borderRadius: '8px', padding: '12px 16px', color: rondeMelding.ok ? '#166534' : '#DC2626', fontSize: '14px', fontWeight: 600 }}>
            {rondeMelding.tekst}
          </div>
        )}
        {bewerkbaar && (
          <p style={{ color: '#6B7280', fontSize: '13px', margin: 0 }}>To clear a result, choose Played, empty both fields and save.</p>
        )}
        <ActieNodig
          aantalMatches={matches.length}
          zonderReservering={matches.filter(m => reserveringen[m.id]?.status !== 'gereserveerd').length}
          aantalProblemen={matches.filter(m => problemen[m.id]).length}
        />

        {matches.map(match => {
          const captainVast = captainVastVan(wedstrijdStatus, ronde?.status, heeftUitkomst(match))
          const probleem = problemen[match.id] ?? null
          const status = captainStatus[match.id] ?? null
          const kiezen = captainKiezen === match.id
          const stoppers = stopSpelers
            .map(s => ({ speler: s, match: s.resterend.find(m => m.groep_id === match.id) }))
            .filter((x): x is { speler: StopSpeler; match: NonNullable<typeof x.match> } => !!x.match)
          return (
          <MatchFormulier
            // Remount when the stored result changes, so the inputs show the saved values.
            key={`${match.id}:${match.status ?? ''}:${match.afwezig_speler_id ?? ''}:${match.uitslag?.games_team1 ?? ''}:${match.uitslag?.games_team2 ?? ''}:${match.invallers.map(i => i.speler_id).join(',')}`}
            match={match}
            forfaitGames={forfaitGames}
            totaalGames={totaalGames}
            bewerkbaar={bewerkbaar}
            uitgeschakeld={ronde?.status === 'Gepland'}
            opslaan={opslaan === match.id}
            melding={meldingen[match.id]}
            onOpslaan={invoer => slaUitkomstOp(match, invoer)}
            onInvallerGewijzigd={laadData}
            captainActie={!kiezen && !heeftEigenCaptainKnop(probleem, status, captainVast) && (
              <CaptainLink alleenLezen={isDemo} captainVast={captainVast} onKlik={() => setCaptainKiezen(match.id)} />
            )}
            stopBlok={stoppers.length > 0 && (
              <StopBlok
                matchId={match.id}
                stoppers={stoppers.map(x => ({ naam: x.speler.naam, status: x.speler.status, captain: x.match.captain }))}
                invoerOpen={invoerOpen && !isDemo}
                bewerkbaar={bewerkbaar}
                kanCaptainWijzigen={!isDemo && !captainVast}
                onCaptain={() => setCaptainKiezen(match.id)}
              />
            )}
          >
            <BaanReservering
              wedstrijdId={params.id as string}
              groepId={match.id}
              reservering={reserveringen[match.id] ?? null}
              locaties={locaties}
              alleenLezen={isDemo || ronde?.status === 'Afgesloten'}
              rondeStart={ronde?.start_datum ?? null}
              rondeEind={ronde?.eind_datum ?? null}
              onGewijzigd={r => setReserveringen(huidig => ({ ...huidig, [match.id]: r }))}
            />
            <MatchActies
              wedstrijdId={params.id as string}
              groepId={match.id}
              probleem={probleem}
              captainStatus={status}
              alleenLezen={isDemo}
              captainVast={captainVast}
              kiezen={kiezen}
              onKiezen={open => setCaptainKiezen(open ? match.id : null)}
              onGewijzigd={async () => { await Promise.all([laadData(), laadProblemen()]) }}
            />
          </MatchFormulier>
          )
        })}
      </div>

    </div>
  )
}

const UITKOMST_OPTIES: { waarde: Uitkomst; label: string }[] = [
  { waarde: 'gespeeld', label: 'Played' },
  { waarde: 'forfait_team1', label: 'Team 1 forfait' },
  { waarde: 'forfait_team2', label: 'Team 2 forfait' },
  { waarde: 'speler_afwezig', label: 'Player absent, no substitute' },
  { waarde: 'niet_gespeeld', label: 'Both teams absent' },
]

// Forfeit games shown for a stored outcome (F is stored in the set row), else the competition default.
function opgeslagenForfait(match: MatchInfo, standaard: number) {
  const u = match.uitslag
  if (match.status === 'forfait_team1') return u?.games_team2 ?? standaard
  if (match.status === 'forfait_team2') return u?.games_team1 ?? standaard
  if (match.status === 'speler_afwezig') return u?.games_team1 ?? standaard
  return standaard
}

// A player who asked to leave or stopped still plays this match: points to the existing tools only. Substitutes and
// 'Player absent' need an open round (Open or Volledig); the captain can also be changed in a planned round.
function StopBlok({ matchId, stoppers, invoerOpen, bewerkbaar, kanCaptainWijzigen, onCaptain }: {
  matchId: string
  stoppers: { naam: string; status: 'open' | 'afgehandeld'; captain: boolean }[]
  invoerOpen: boolean
  bewerkbaar: boolean
  kanCaptainWijzigen: boolean
  onCaptain: () => void
}) {
  const link = { color: '#1F5C99', fontSize: '12px', fontWeight: 700, textDecoration: 'underline', background: 'none', border: 'none', padding: 0, cursor: 'pointer', width: 'auto' } as const
  return (
    <div role="note" style={{ background: '#FEF9C3', border: '1px solid #FDE68A', borderRadius: '8px', padding: '10px 12px', margin: '0 0 12px 0', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {stoppers.map(s => (
        <div key={s.naam} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px', minWidth: 0 }}>
          <span style={{ color: '#854D0E', fontSize: '13px', fontWeight: 700, overflowWrap: 'anywhere' }}>{s.status === 'open' ? `${s.naam} asked to leave` : `${s.naam} stopped`}</span>
          {invoerOpen && <a href={`#invaller-${matchId}`} style={link}>Find a substitute</a>}
          {bewerkbaar && <a href={`#uitkomst-${matchId}`} style={link}>Mark absent</a>}
          {s.captain && kanCaptainWijzigen && <button type="button" onClick={onCaptain} style={link}>Change captain</button>}
          {!invoerOpen && !bewerkbaar && <span style={{ color: '#854D0E', fontSize: '12px' }}>A substitute or an absent result can be entered once this round opens.</span>}
        </div>
      ))}
    </div>
  )
}

function MatchFormulier({ match, forfaitGames, totaalGames, bewerkbaar, uitgeschakeld, opslaan, melding, onOpslaan, onInvallerGewijzigd, captainActie, stopBlok, children }: {
  match: MatchInfo
  forfaitGames: number
  totaalGames: number | null
  bewerkbaar: boolean
  uitgeschakeld: boolean
  opslaan: boolean
  melding?: { ok: boolean; tekst: string }
  onOpslaan: (invoer: UitkomstInvoer) => void
  onInvallerGewijzigd: () => Promise<void>
  // Shown next to the Captain line: the 'Change captain' link, when no other block offers it.
  captainActie?: React.ReactNode
  // The yellow 'asked to leave' / 'stopped' block, shown under the teams.
  stopBlok?: React.ReactNode
  children?: React.ReactNode
}) {
  const opgeslagenUitkomst: Uitkomst = isUitkomst(match.status) ? match.status : 'gespeeld'
  const gespeeld = opgeslagenUitkomst === 'gespeeld'
  const [uitkomst, setUitkomst] = useState<Uitkomst>(opgeslagenUitkomst)
  const [g1, setG1] = useState(gespeeld ? match.uitslag?.games_team1?.toString() ?? '' : '')
  const [g2, setG2] = useState(gespeeld ? match.uitslag?.games_team2?.toString() ?? '' : '')
  // The score field that was filled in automatically (total minus the other score), or null.
  // A field the user typed in is never overwritten.
  const [autoVeld, setAutoVeld] = useState<'g1' | 'g2' | null>(null)
  const [forfait, setForfait] = useState(String(opgeslagenForfait(match, forfaitGames)))
  const [afwezige, setAfwezige] = useState(match.afwezig_speler_id ?? '')
  const { primaryColor, secondaryColor } = useTenantContext()
  const opgeslagen = heeftUitkomst(match)
  // Substitute links: only on an editable page (kanUitslagenInvoeren via bewerkbaar), and only while the match
  // has no result or the outcome 'Player absent, no substitute' (which assigning a substitute replaces).
  const metInvaller = match.invallers.length > 0
  const magInvallerToewijzen = bewerkbaar && !uitgeschakeld && (!opgeslagen || match.status === 'speler_afwezig')
  const magInvallerVerwijderen = bewerkbaar && !uitgeschakeld && !opgeslagen
  // With a substitute the outcome 'Player absent, no substitute' is not offered (unless it is the current value).
  const uitkomstOpties = UITKOMST_OPTIES.filter(o => !(metInvaller && o.waarde === 'speler_afwezig' && uitkomst !== 'speler_afwezig'))
  const label = uitkomstLabel(match.status)
  const inputStyle = {
    width: '60px', padding: '6px 8px', border: '1px solid #E5E7EB', borderRadius: '6px',
    fontSize: '15px', textAlign: 'center' as const, fontWeight: 700,
    background: bewerkbaar ? '#ffffff' : '#F9FAFB',
  }
  const tekstStijl = { color: '#6B7280', fontSize: '12px' }
  const rij = { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' as const }
  const u = match.uitslag
  const naam = (id: string) => {
    const speler = match.spelers.find(s => s.id === id)
    return speler ? `${speler.voornaam} ${speler.achternaam}` : '?'
  }
  const vier = u ? [
    { id: u.team1_speler1_id, team: 1 }, { id: u.team1_speler2_id, team: 1 },
    { id: u.team2_speler1_id, team: 2 }, { id: u.team2_speler2_id, team: 2 },
  ] : []

  // With a total: a whole number from 0 to the total in one score fills the other score with the rest,
  // when the other field is empty or was filled in automatically before.
  function wijzigScore(veld: 'g1' | 'g2', waarde: string) {
    const ander = veld === 'g1' ? 'g2' : 'g1'
    const zetAnder = ander === 'g1' ? setG1 : setG2
    const anderWaarde = ander === 'g1' ? g1 : g2
    ;(veld === 'g1' ? setG1 : setG2)(waarde)
    let auto = autoVeld === veld ? null : autoVeld // the user typed in this field now
    const getal = leesGames(waarde)
    if (totaalGames !== null && getal !== null && !Number.isNaN(getal) && getal <= totaalGames
      && (anderWaarde.trim() === '' || autoVeld === ander)) {
      zetAnder(String(totaalGames - getal))
      auto = ander
    }
    setAutoVeld(auto)
  }
  const s1 = leesGames(g1)
  const s2 = leesGames(g2)
  const somKlopt = totaalGames === null || s1 === null || s2 === null || Number.isNaN(s1) || Number.isNaN(s2) || s1 + s2 === totaalGames

  const forfaitVeld = (
    <div style={rij}>
      <label style={tekstStijl} htmlFor={`f-${match.id}`}>{uitkomst === 'speler_afwezig' ? 'Games for the other players' : 'Games for the other team'}</label>
      <input id={`f-${match.id}`} type="number" inputMode="numeric" min={0} max={MAX_GAMES} step={1} value={forfait} onChange={e => setForfait(e.target.value)}
        readOnly={!bewerkbaar} disabled={uitgeschakeld} style={inputStyle} />
    </div>
  )

  return (
    <div id={`match-${match.id}`} style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', overflow: 'hidden' }}>
      <div style={{ background: primaryColor, padding: '12px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ color: secondaryColor, fontWeight: 700, fontSize: '13px' }}>Match {match.baan_nummer}{metInvaller ? ' (with substitute)' : ''}</span>
        {label && <span style={{ color: 'rgba(255,255,255,0.8)', fontSize: '12px', fontWeight: 600 }}>{label}</span>}
      </div>
      <div style={{ padding: '14px 20px' }}>
        <p style={{ fontSize: '14px', color: '#374151', margin: '0 0 12px 0' }}>
          {teamsTekst(match)}
          {(captainTekst(match) || captainActie) && (
            <span className="captain-regel" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 12px', fontSize: '12px', color: '#6B7280', marginTop: '2px', minWidth: 0 }}>
              {captainTekst(match) && <span style={{ overflowWrap: 'anywhere' }}>{captainTekst(match)}</span>}
              {captainActie}
            </span>
          )}
        </p>
        {stopBlok}
        <div id={`invaller-${match.id}`}>
          <InvallerBeheer match={match} magToewijzen={magInvallerToewijzen} magVerwijderen={magInvallerVerwijderen} onGewijzigd={onInvallerGewijzigd} />
        </div>
        {u ? (
          <form
            onSubmit={e => { e.preventDefault(); onOpslaan({ uitkomst, g1, g2, forfait, afwezige }) }}
            style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
          >
            <div style={rij}>
              <label style={tekstStijl} htmlFor={`uitkomst-${match.id}`}>Outcome</label>
              <select id={`uitkomst-${match.id}`} value={uitkomst} onChange={e => setUitkomst(e.target.value as Uitkomst)}
                disabled={!bewerkbaar || uitgeschakeld}
                style={{ padding: '6px 8px', border: '1px solid #E5E7EB', borderRadius: '6px', fontSize: '14px', background: bewerkbaar ? '#ffffff' : '#F9FAFB' }}>
                {uitkomstOpties.map(o => <option key={o.waarde} value={o.waarde}>{o.label}</option>)}
              </select>
            </div>

            {uitkomst === 'gespeeld' && (
              // Row stays a row and the two score fields stay side by side on narrow screens:
              // responsive.css makes form inputs width 100% !important, so maxWidth caps them at 80px there.
              <div style={{ ...rij, flexDirection: 'row' }}>
                <label style={tekstStijl} htmlFor={`g1-${match.id}`}>Games team 1</label>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'nowrap' }}>
                  <input id={`g1-${match.id}`} type="number" inputMode="numeric" min={0} max={MAX_GAMES} step={1} value={g1} onChange={e => wijzigScore('g1', e.target.value)}
                    readOnly={!bewerkbaar} disabled={uitgeschakeld} style={{ ...inputStyle, maxWidth: '80px', flexShrink: 0 }} />
                  <span style={{ color: '#9CA3AF', fontWeight: 700 }}>-</span>
                  <input id={`g2-${match.id}`} type="number" inputMode="numeric" min={0} max={MAX_GAMES} step={1} value={g2} onChange={e => wijzigScore('g2', e.target.value)}
                    readOnly={!bewerkbaar} disabled={uitgeschakeld} style={{ ...inputStyle, maxWidth: '80px', flexShrink: 0 }} />
                </span>
                <label style={tekstStijl} htmlFor={`g2-${match.id}`}>Games team 2</label>
              </div>
            )}
            {uitkomst === 'gespeeld' && !somKlopt && (
              // Only a note: saving is never blocked by it.
              <p role="status" style={{ margin: 0, padding: '8px 12px', background: '#FEF9C3', border: '1px solid #FDE68A', borderRadius: '6px', color: '#854D0E', fontSize: '13px' }}>
                The scores add up to {(s1 ?? 0) + (s2 ?? 0)}, not {totaalGames}. You can still save.
              </p>
            )}

            {(uitkomst === 'forfait_team1' || uitkomst === 'forfait_team2') && forfaitVeld}

            {uitkomst === 'speler_afwezig' && (
              <>
                <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <legend style={{ ...tekstStijl, marginBottom: '6px' }}>Who was absent?</legend>
                  {vier.map(s => (
                    <label key={s.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', color: '#374151' }}>
                      <input type="radio" name={`afwezig-${match.id}`} value={s.id} checked={afwezige === s.id}
                        onChange={() => setAfwezige(s.id)} disabled={!bewerkbaar || uitgeschakeld} />
                      {naam(s.id)} <span style={{ color: '#9CA3AF', fontSize: '12px' }}>(team {s.team})</span>
                    </label>
                  ))}
                </fieldset>
                {forfaitVeld}
                <p style={{ ...tekstStijl, margin: 0 }}>The three other players each get these games. The absent player gets 0 games and an F.</p>
              </>
            )}

            {uitkomst === 'niet_gespeeld' && (
              <p style={{ ...tekstStijl, margin: 0 }}>Saved as 0 - 0. All four players get 0 points.</p>
            )}

            {bewerkbaar && (
              <div>
                <button
                  type="submit"
                  disabled={opslaan}
                  style={{
                    background: opgeslagen ? '#DCFCE7' : secondaryColor,
                    color: opgeslagen ? '#166534' : primaryColor,
                    padding: '6px 16px', borderRadius: '6px', border: 'none',
                    fontWeight: 700, fontSize: '12px', cursor: 'pointer', opacity: opslaan ? 0.7 : 1,
                  }}
                >
                  {opslaan ? '...' : 'Save'}
                </button>
              </div>
            )}
          </form>
        ) : (
          <p style={{ color: '#DC2626', fontSize: '13px', margin: 0 }}>This match has no result row.</p>
        )}
        {melding && (
          <p style={{ color: melding.ok ? '#166534' : '#DC2626', fontSize: '13px', fontWeight: 600, margin: '10px 0 0 0' }} role="status">{melding.tekst}</p>
        )}
        {children}
      </div>
    </div>
  )
}
