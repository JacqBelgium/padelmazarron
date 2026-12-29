'use client'

import React, { useEffect, useState } from 'react'
import NiveauBadge, { leesNiveauStatus, niveauSorteerwaarde, type NiveauStatus } from '@/components/NiveauBadge'
import { createClient } from '@/lib/supabase/client'
import { useParams } from 'next/navigation'
import { useDemo } from '@/lib/useDemo'
import type { Wedstrijd, Speler, Deelname } from '@/types/database'
import TenantNav from '@/components/TenantNav'
import { useTenantContext } from '@/lib/TenantContext'
import WedstrijdInstellingenVelden from '@/components/WedstrijdInstellingenVelden'
import Bevestiging from '@/components/Bevestiging'
import { CompetitieNaam } from '@/components/TestBadge'
import { competitieSoortLabel, competitieStatusLabel, geslachtLabel } from '@/lib/labels'
import { nietPassendBericht, pastBijSoort, soortVan } from '@/lib/competitie-soort'
import { MAX_UITNODIGINGEN_PER_KEER, uitnodigingStatusLabel, type UitnodigingStatus } from '@/lib/uitnodiging-status'
import type { UitnodigingResultaat } from '@/app/api/uitnodigingen/stuur/route'
import { laadOpenProblemen, problemenTekst, type OpenProbleem } from '@/lib/problemen-weergave'
import { laadPlaatsVrij, plaatsVrijTekst, type PlaatsVrij } from '@/lib/wachtlijst-weergave'
import {
  datumKort, handelStopVerzoekAf, laadStopActies, laadStopSpelers, stopGestoptTekst, stopOpenTekst, type StopActie, type StopSpeler,
} from '@/lib/stop-verzoeken-weergave'
import { rondeStatusLabel } from '@/lib/ronde-weergave'
import { aantalRondesVan, leesGroepschatLink, legeInstellingen, naarPayload, pasVeldAan, waardenUitWedstrijd, wedstrijdSamenvatting, type InstellingenWaarden } from '@/lib/wedstrijd-instellingen'

type DeelnameMetSpeler = Deelname & {
  spelers: { voornaam: string; achternaam: string; geslacht: string; status: string; email: string | null } | null
}

type GenereerAntwoord = { status: number; data: { fout?: string; rondes?: number; wedstrijden_per_ronde?: number; einddatum?: string } }

export default function WedstrijdBeheerPage() {
  const [wedstrijd, setWedstrijd] = useState<Wedstrijd | null>(null)
  const [alleSpelers, setAlleSpelers] = useState<Speler[]>([])
  const [deelnames, setDeelnames] = useState<DeelnameMetSpeler[]>([])
  // Players selected to be invited (at most MAX_UITNODIGINGEN_PER_KEER at a time).
  const [geselecteerd, setGeselecteerd] = useState<Set<string>>(new Set())
  // Invitation status per email address (lower case) for this competition.
  const [uitnodigingen, setUitnodigingen] = useState<Map<string, UitnodigingStatus>>(new Map())
  // Waiting-list invitation id per email address (lower case), for 'Add as participant'.
  const [wachtlijstIds, setWachtlijstIds] = useState<Map<string, string>>(new Map())
  // A free place with players on the waiting list (Concept, not demo/test), from the server; null: none.
  const [plaatsVrij, setPlaatsVrij] = useState<PlaatsVrij | null>(null)
  // Player (speler id) whose move from the waiting list is being confirmed.
  const [toevoegVraag, setToevoegVraag] = useState<string | null>(null)
  // Actief: players who asked to leave or stopped, with their remaining matches (and the reason, for this page only),
  // and the Action needed lines for them (not for demo/test). Admin page only.
  const [stopSpelers, setStopSpelers] = useState<StopSpeler[]>([])
  const [stopActie, setStopActie] = useState<StopActie | null>(null)
  // Result of the last confirm or decline in the leave-request panel.
  const [stopMelding, setStopMelding] = useState<{ ok: boolean; tekst: string } | null>(null)
  // Per player: is a level known for the competition's sport? Only true/false, never the level itself.
  const [niveaus, setNiveaus] = useState<Map<string, NiveauStatus>>(new Map())
  const [sortering, setSortering] = useState<'naam' | 'niveau'>('naam')
  // Search in the invite list (first name, last name, email); the selection is kept while searching.
  const [zoekterm, setZoekterm] = useState('')
  // Result of the last 'Invite selected' per player.
  const [resultaten, setResultaten] = useState<Map<string, { ok: boolean; tekst: string }>>(new Map())
  const [uitnodigen, setUitnodigen] = useState(false)
  // Player (speler id) whose removal or invitation withdrawal is being confirmed.
  const [verwijderVraag, setVerwijderVraag] = useState<string | null>(null)
  const [instellingen, setInstellingen] = useState<InstellingenWaarden>(legeInstellingen)
  const [bestaandeRondes, setBestaandeRondes] = useState(0)
  const [naam, setNaam] = useState('')
  const [laden, setLaden] = useState(true)
  const [opslaan, setOpslaan] = useState(false)
  const [bericht, setBericht] = useState('')
  const [fout, setFout] = useState('')
  // Any result or outcome other than planned: the schedule can then no longer be regenerated.
  const [heeftUitslagen, setHeeftUitslagen] = useState(false)
  // Open inline confirmation: start the competition or regenerate the schedule.
  const [vraag, setVraag] = useState<'start' | 'regenereer' | null>(null)
  // Open court problems of this competition, by round and match; for the 'Action needed' tile.
  const [problemen, setProblemen] = useState<OpenProbleem[]>([])
  const params = useParams()
  const supabase = createClient()
  const { primaryColor, secondaryColor, naam: organisatieNaam } = useTenantContext()
  const { isDemo } = useDemo()
  const id = params.id as string

  useEffect(() => {
    laadData(); laadUitnodigingen(); laadNiveauStatus(); laadPlaatsVrijHier()
    laadStop()
    laadOpenProblemen(id).then(open => { if (open) setProblemen(open) })
  }, [])

  // Level per player from a server route (service role): the number only for players who share it with this club
  // (never for a Super Admin), otherwise known or unknown. On any error no label is shown.
  async function laadStop() {
    await Promise.all([
      laadStopSpelers(id).then(setStopSpelers),
      laadStopActies(id).then(acties => setStopActie(acties[id] ?? null)),
    ])
  }

  // After a confirm or decline: the panel, the Action needed tile and the participant and invitation lists.
  async function naStopAfhandeling() {
    await Promise.all([laadStop(), laadData(), laadUitnodigingen()])
  }

  async function laadNiveauStatus() {
    try {
      const response = await fetch(`/api/wedstrijden/${id}/niveaus`, { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      const niveaus: Record<string, unknown> = data?.niveaus && typeof data.niveaus === 'object' ? data.niveaus : {}
      setNiveaus(new Map(Object.entries(niveaus).map(([spelerId, waarde]) => [spelerId, leesNiveauStatus(waarde)])))
    } catch {
      // Leave the labels out.
    }
  }

  // Invitation statuses come from a server route (service role); on any error the list simply shows none.
  async function laadUitnodigingen() {
    try {
      const response = await fetch(`/api/wedstrijden/${id}/uitnodigingen`, { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      const rijen: { email: string; status: UitnodigingStatus; wachtlijst_id?: string }[] = Array.isArray(data?.uitnodigingen) ? data.uitnodigingen : []
      setUitnodigingen(new Map(rijen.map(r => [r.email, r.status])))
      setWachtlijstIds(new Map(rijen.filter(r => r.status === 'wachtlijst' && typeof r.wachtlijst_id === 'string').map(r => [r.email, r.wachtlijst_id as string])))
    } catch {
      // Leave the statuses as they are.
    }
  }

  async function laadPlaatsVrijHier() {
    setPlaatsVrij((await laadPlaatsVrij(id))[id] ?? null)
  }

  async function laadData() {
    const [{ data: w }, { data: d }, { count: rondesAantal }, { data: groepen }] = await Promise.all([
      supabase.from('wedstrijden').select('*').eq('id', id).single(),
      supabase.from('deelnames').select('*, spelers(voornaam, achternaam, geslacht, status, email)').eq('wedstrijd_id', id),
      supabase.from('rondes').select('id', { count: 'exact', head: true }).eq('wedstrijd_id', id),
      supabase.from('groepen').select('status, rondes!inner(wedstrijd_id), sets(games_team1, games_team2)').eq('rondes.wedstrijd_id', id),
    ])
    // Player picker: only active (not blocked) players of the competition's own organization, loaded in blocks
    // of 1000 so a large organization is never cut off (same approach as invallers.ts).
    const s: Speler[] = []
    if (w) {
      for (let van = 0; ; van += 1000) {
        const { data, error } = await supabase
          .from('spelers').select('*').eq('club_id', w.club_id).eq('status', 'Actief')
          .order('achternaam').order('id')
          .range(van, van + 999)
        if (error) break
        s.push(...((data ?? []) as Speler[]))
        if (!data || data.length < 1000) break
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setHeeftUitslagen(((groepen ?? []) as any[]).some(g =>
      (g.status && g.status !== 'gepland')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      || (g.sets ?? []).some((set: any) => set.games_team1 !== null || set.games_team2 !== null)))
    setBestaandeRondes(rondesAantal ?? 0)
    setWedstrijd(w)
    if (w) { setInstellingen(waardenUitWedstrijd(w)); setNaam(w.naam ?? '') }
    setAlleSpelers(s)
    setDeelnames((d ?? []) as DeelnameMetSpeler[])
    setLaden(false)
  }

  const isConcept = wedstrijd?.status === 'Concept'
  const maxDeelnemers = wedstrijd?.max_deelnemers ?? 0
  // Only confirmed participants whose speler is still active count, exactly as the schedule route does.
  const bevestigdeActieven = deelnames.filter(d => d.uitnodiging_status === 'bevestigd' && d.spelers?.status === 'Actief')
  const kanStarten = isConcept && maxDeelnemers > 0 && bevestigdeActieven.length === maxDeelnemers
  // The saved type decides who the picker offers; a changed but unsaved type has no effect yet.
  const soort = soortVan(wedstrijd)
  const volledigeNaam = (s: { voornaam?: string | null; achternaam?: string | null } | null | undefined) =>
    `${s?.voornaam ?? ''} ${s?.achternaam ?? ''}`.trim()

  // Confirmed participants by speler id, and the status shown per player in the list.
  const deelnemerIds = new Set(deelnames.filter(d => d.uitnodiging_status === 'bevestigd').map(d => d.speler_id))
  function spelerStatus(speler: Speler): { label: string; vast: boolean } {
    if (deelnemerIds.has(speler.id)) return { label: 'Participant', vast: true }
    const status = uitnodigingen.get((speler.email ?? '').trim().toLowerCase())
    // Participants and open (or accepted) invitations cannot be selected again.
    return { label: uitnodigingStatusLabel(status), vast: status === 'open' || status === 'geaccepteerd' }
  }

  function toggleSpeler(sid: string) {
    if (!isConcept || isDemo) return
    setFout(''); setBericht('')
    const n = new Set(geselecteerd)
    if (n.has(sid)) n.delete(sid)
    else if (n.size >= MAX_UITNODIGINGEN_PER_KEER) { setFout(`You can invite at most ${MAX_UITNODIGINGEN_PER_KEER} players at a time.`); return }
    else n.add(sid)
    setGeselecteerd(n)
  }

  // Sends an email invitation to every selected player (through /api/uitnodigingen/stuur and the home app).
  // The maximum number of participants does not apply: players who accept when the competition is full go on the waiting list.
  async function nodigUit() {
    if (isDemo || !isConcept) return
    const spelerIds = [...geselecteerd]
    if (spelerIds.length === 0) { setFout('Select at least one player.'); return }
    if (spelerIds.length > MAX_UITNODIGINGEN_PER_KEER) { setFout(`You can invite at most ${MAX_UITNODIGINGEN_PER_KEER} players at a time.`); return }
    setUitnodigen(true); setFout(''); setBericht(''); setResultaten(new Map())
    try {
      const response = await fetch('/api/uitnodigingen/stuur', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wedstrijd_id: id, speler_ids: spelerIds }),
      })
      const data = await response.json().catch(() => ({}))
      const lijst: UitnodigingResultaat[] = Array.isArray(data?.resultaten) ? data.resultaten : []
      if (!response.ok || lijst.length === 0) { setFout(data?.fout ?? 'Could not send the invitations. Please try again.'); return }
      setResultaten(new Map(lijst.map(r => [r.speler_id, { ok: r.ok, tekst: r.tekst }])))
      const verstuurd = lijst.filter(r => r.ok).length
      const nietVerstuurd = lijst.length - verstuurd
      if (verstuurd === 0) setFout('No invitations were sent. See the result next to each player.')
      else setBericht(`✓ ${verstuurd} ${verstuurd === 1 ? 'invitation' : 'invitations'} sent.${nietVerstuurd > 0 ? ` ${nietVerstuurd} not sent: see the result next to each player.` : ''}`)
      setGeselecteerd(new Set())
      await laadUitnodigingen()
    } catch {
      setFout('Could not send the invitations. Please try again.')
    } finally {
      setUitnodigen(false)
    }
  }

  // Removes exactly one participation row (only in Concept, not in demo).
  // Removes one player through the server route: deletes that participation (if any) and withdraws the player's
  // invitations for this competition, so the player can be invited again. Also used for 'Withdraw' on an open or
  // waiting-list invitation (there is no participation then). Only in Concept, not in demo.
  async function trekIn(spelerId: string, isDeelnemer: boolean) {
    if (isDemo || !isConcept) return
    setVerwijderVraag(null)
    setOpslaan(true); setFout(''); setBericht('')
    try {
      const response = await fetch(`/api/wedstrijden/${id}/deelnemers/verwijder`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speler_id: spelerId }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) setFout(data?.fout ?? (isDeelnemer ? 'Could not remove the participant. Please try again.' : 'The invitation could not be withdrawn. Please try again.'))
      else if (isDeelnemer) setBericht('✓ Participant removed. You can invite the player again.')
      else setBericht(data?.ingetrokken > 0 ? '✓ Invitation withdrawn. You can invite the player again.' : 'There was no open invitation to withdraw.')
      // Also after an error: the participation may already be gone.
      await Promise.all([laadData(), laadUitnodigingen(), laadPlaatsVrijHier()])
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setOpslaan(false)
    }
  }

  // Moves one waiting-list player into the competition (server route: Concept only, a free place, current consent).
  // The player gets an email; a failed email does not undo the move.
  async function voegToeVanWachtlijst(speler: Speler, uitnodigingId: string) {
    if (isDemo || !isConcept) return
    setToevoegVraag(null)
    setOpslaan(true); setFout(''); setBericht('')
    try {
      const response = await fetch(`/api/wedstrijden/${id}/wachtlijst/toevoegen`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uitnodiging_id: uitnodigingId }),
      })
      const data = await response.json().catch(() => ({}))
      const wie = volledigeNaam(speler) || 'The player'
      if (!response.ok) setFout(data?.fout ?? 'Could not add the player. Please try again.')
      else if (data?.al_deelnemer) setBericht(`${wie} is already a participant.`)
      else if (data?.mail === 'verstuurd') setBericht(`✓ ${wie} is now a participant and got an email.`)
      else setBericht(`✓ ${wie} is now a participant. The email to the player could not be sent.`)
      await Promise.all([laadData(), laadUitnodigingen(), laadPlaatsVrijHier()])
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setOpslaan(false)
    }
  }

  async function slaInstellingenOp(e: React.FormEvent) {
    e.preventDefault()
    if (isDemo) return
    setFout(''); setBericht('')
    // Same rule as when creating: the name is required (no length limit there either).
    if (!naam.trim()) { setFout('Enter a competition name.'); return }

    // After the start only the name, showing F publicly and the group chat link can change; the duration,
    // total and forfeit games are read-only and not written.
    if (!isConcept) {
      const groepschat = leesGroepschatLink(instellingen.groepschatLink)
      if ('fout' in groepschat) { setFout(groepschat.fout); return }
      setOpslaan(true)
      const { error } = await supabase.from('wedstrijden').update({ naam, toon_forfaits_publiek: instellingen.toonForfaitsPubliek, groepschat_link: groepschat.groepschat_link }).eq('id', id)
      if (error) setFout(`Error: ${error.message}`)
      else { setBericht('✓ Settings saved.'); await laadData() }
      setOpslaan(false)
      return
    }

    const resultaat = naarPayload(instellingen)
    if ('fout' in resultaat) { setFout(resultaat.fout); return }
    if (bevestigdeActieven.length > resultaat.payload.max_deelnemers) {
      setFout(`This competition has ${bevestigdeActieven.length} participants; remove some before lowering the maximum to ${resultaat.payload.max_deelnemers}.`)
      return
    }
    // Widening to Everyone is always allowed; restricting to Men or Women only when every confirmed participant fits.
    const nieuweSoort = resultaat.payload.competitie_soort
    const nietPassend = bevestigdeActieven.filter(d => !pastBijSoort(d.spelers?.geslacht, nieuweSoort)).map(d => volledigeNaam(d.spelers))
    const melding = nietPassendBericht(nietPassend, nieuweSoort)
    if (melding) { setFout(`${melding} Remove them from the participants first, or choose Everyone.`); return }
    setOpslaan(true)
    const { error } = await supabase.from('wedstrijden').update({ ...resultaat.payload, naam }).eq('id', id)
    if (error) setFout(`Error: ${error.message}`)
    else { setBericht('✓ Settings saved.'); await laadData() }
    setOpslaan(false)
  }

  // Calls the route. The route refuses (409) when any result or outcome exists. Returns the data on success.
  async function genereer(): Promise<GenereerAntwoord['data'] | null> {
    const response = await fetch('/api/schema/genereer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wedstrijd_id: id }),
    })
    const data: GenereerAntwoord['data'] = await response.json().catch(() => ({}))
    if (data.fout) { setFout(data.fout); return null }
    if (!response.ok) { setFout('Could not generate the schedule.'); return null }
    return data
  }

  const resultaatTekst = (data: GenereerAntwoord['data']) =>
    `${data.rondes} rounds, ${data.wedstrijden_per_ronde} matches per round, last round ends ${data.einddatum}.`

  async function startCompetitie() {
    if (isDemo || !kanStarten) return
    setVraag(null)
    setOpslaan(true); setFout(''); setBericht('')
    const data = await genereer()
    if (!data) { setOpslaan(false); return }

    // The status only changes once the schedule exists.
    const { error } = await supabase.from('wedstrijden').update({ status: 'Actief' }).eq('id', id)
    if (error) {
      setFout(`The schedule was generated, but the competition could not be started: ${error.message}. Please try again.`)
    } else {
      setBericht(`✓ Competition started! ${resultaatTekst(data)}`)
    }
    await laadData()
    setOpslaan(false)
  }

  async function regenereerSchema() {
    if (isDemo || heeftUitslagen) return
    setVraag(null)
    setOpslaan(true); setFout(''); setBericht('')
    const data = await genereer()
    if (data) {
      setBericht(`✓ Schedule regenerated! ${resultaatTekst(data)}`)
      await laadData()
    }
    setOpslaan(false)
  }

  if (laden) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
      <div style={{ color: secondaryColor }}>Loading...</div>
    </div>
  )
  if (!wedstrijd) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif' }}>Not found.</div>

  const aantalGeselecteerd = geselecteerd.size
  const vol = bevestigdeActieven.length >= maxDeelnemers
  // Invite list: players who fit the type, plus already selected players. Confirmed participants are left out:
  // they are shown in the participants list above. The counter counts only this list.
  const uitnodigbareSpelers = alleSpelers.filter(speler => !deelnemerIds.has(speler.id) && (pastBijSoort(speler.geslacht, soort) || geselecteerd.has(speler.id)))
  // Search: every word must occur in the first name, last name or email (case-insensitive, parts of words work).
  const zoekwoorden = zoekterm.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const gefilterdeSpelers = zoekwoorden.length === 0
    ? uitnodigbareSpelers
    : uitnodigbareSpelers.filter(speler => {
      const tekst = `${speler.voornaam ?? ''} ${speler.achternaam ?? ''} ${speler.email ?? ''}`.toLowerCase()
      return zoekwoorden.every(woord => tekst.includes(woord))
    })
  // By name: as loaded (last name). By level: visible levels from 1 to 9, the others at the end, each by name.
  const zichtbareSpelers = sortering === 'naam'
    ? gefilterdeSpelers
    : gefilterdeSpelers
      .map((speler, index) => ({ speler, index }))
      .sort((a, b) => niveauSorteerwaarde(niveaus.get(a.speler.id)) - niveauSorteerwaarde(niveaus.get(b.speler.id)) || a.index - b.index)
      .map(({ speler }) => speler)
  const deelnemersGesorteerd = deelnames
    .filter(d => d.uitnodiging_status === 'bevestigd')
    .sort((a, b) => (a.spelers?.achternaam ?? '').localeCompare(b.spelers?.achternaam ?? ''))
  const rondesTekst = `${aantalRondesVan(wedstrijd, bestaandeRondes)}${wedstrijd.datum_tot ? ` · until ${wedstrijd.datum_tot}` : ''}`

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      <TenantNav back={{ href: '/beheer/wedstrijden', label: 'Competitions' }} />


      <div style={{ background: primaryColor, padding: '32px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', flexWrap: 'wrap', gap: '16px', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div>
            <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}>{organisatieNaam}</p>
            <h1 style={{ color: '#ffffff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: '0 0 8px 0' }}><CompetitieNaam naam={wedstrijd.naam} /></h1>
            <span style={{ background: wedstrijd.status === 'Actief' ? '#DCFCE7' : '#FEF9C3', color: wedstrijd.status === 'Actief' ? '#166534' : '#854D0E', padding: '3px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 600 }}>
              {competitieStatusLabel(wedstrijd.status)}
            </span>
          </div>
          {!isDemo && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
              {isConcept && (
                <>
                  <button onClick={() => { setVraag('start'); setFout(''); setBericht('') }} disabled={opslaan || !kanStarten || vraag !== null} style={{ background: kanStarten ? '#16A34A' : '#6B7280', color: '#ffffff', padding: '10px 20px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '14px', cursor: kanStarten && !opslaan ? 'pointer' : 'not-allowed', opacity: kanStarten ? 1 : 0.7 }}>
                    {opslaan ? 'Working...' : '▶ Start competition'}
                  </button>
                  {!kanStarten && (
                    <span style={{ color: 'rgba(255,255,255,0.8)', fontSize: '12px' }}>
                      You need exactly {maxDeelnemers} participants (now {bevestigdeActieven.length}).
                    </span>
                  )}
                </>
              )}
              {wedstrijd.status === 'Actief' && (
                <>
                  <button onClick={() => { setVraag('regenereer'); setFout(''); setBericht('') }} disabled={opslaan || heeftUitslagen || vraag !== null} style={{ background: 'transparent', color: '#ffffff', padding: '10px 20px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.4)', fontWeight: 600, fontSize: '14px', cursor: heeftUitslagen ? 'not-allowed' : 'pointer', opacity: heeftUitslagen ? 0.6 : 1 }}>
                    {opslaan ? 'Working...' : '↻ Regenerate schedule'}
                  </button>
                  {heeftUitslagen && (
                    <span style={{ color: 'rgba(255,255,255,0.8)', fontSize: '12px' }}>
                      Results have been entered, so the schedule can no longer be regenerated.
                    </span>
                  )}
                </>
              )}
            </div>
          )}
          {vraag === 'start' && (
            <div style={{ flex: '1 1 100%' }}>
              <Bevestiging
                vraag="Start this competition?"
                competitie={wedstrijd.naam}
                details={`${bevestigdeActieven.length} participants. A schedule of ${aantalRondesVan(wedstrijd, bestaandeRondes)} rounds is generated, and participants can no longer be added or removed.`}
                bezig={opslaan}
                onBevestig={startCompetitie}
                onAnnuleer={() => setVraag(null)}
              />
            </div>
          )}
          {vraag === 'regenereer' && (
            <div style={{ flex: '1 1 100%' }}>
              <Bevestiging
                vraag="Regenerate the schedule?"
                competitie={wedstrijd.naam}
                details={`All ${bestaandeRondes} rounds and their matches are deleted and a new schedule is made. No results have been entered yet.`}
                bezig={opslaan}
                gevaarlijk
                onBevestig={regenereerSchema}
                onAnnuleer={() => setVraag(null)}
              />
            </div>
          )}
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '32px' }}>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '16px', marginBottom: '24px' }}>
          {[
            { label: 'Start date', value: wedstrijd.datum_van },
            { label: 'Format', value: 'Mixed rotating' },
            { label: 'Who can take part', value: competitieSoortLabel(soort) },
            { label: 'Rounds', value: rondesTekst },
            { label: 'Matches per round', value: String(maxDeelnemers / 4) },
            { label: 'Match', value: wedstrijdSamenvatting(wedstrijd) },
            { label: 'Participants', value: `${bevestigdeActieven.length} / ${maxDeelnemers}` },
          ].map(item => (
            <div key={item.label} style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '10px', padding: '16px' }}>
              <p style={{ color: '#9CA3AF', fontSize: '12px', margin: '0 0 4px 0' }}>{item.label}</p>
              <p style={{ color: primaryColor, fontWeight: 700, fontSize: '15px', margin: 0 }}>{item.value}</p>
            </div>
          ))}
        </div>

        {problemen.length > 0 && (
          // Admin page only: links to the first round with an open court problem (the list is sorted by round).
          <a href={`/beheer/wedstrijden/${id}/rondes/${problemen[0].ronde_id}`}
            style={{ display: 'block', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px', padding: '16px 20px', marginBottom: '24px', textDecoration: 'none' }}>
            <span style={{ display: 'block', color: '#B91C1C', fontWeight: 800, fontSize: '15px' }}>Action needed: {problemen.length}</span>
            <span style={{ display: 'block', color: '#7F1D1D', fontSize: '13px', marginTop: '2px' }}>
              {problemenTekst(problemen.length)}. Open Round {problemen[0].ronde_nummer} →
            </span>
          </a>
        )}

        {isConcept && plaatsVrij && (
          // Admin page only: a free place and players on the waiting list. Counts only, no names.
          <a href="#uitnodigen"
            style={{ display: 'block', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px', padding: '16px 20px', marginBottom: '24px', textDecoration: 'none' }}>
            <span style={{ display: 'block', color: '#B91C1C', fontWeight: 800, fontSize: '15px' }}>Action needed</span>
            <span style={{ display: 'block', color: '#7F1D1D', fontSize: '13px', marginTop: '2px' }}>
              {plaatsVrijTekst(plaatsVrij.naam, plaatsVrij.wachtlijst)}. Choose who to add in the invite list →
            </span>
          </a>
        )}

        {wedstrijd.status === 'Actief' && stopActie && (
          // Admin page only: requests to leave and stopped players with matches to arrange. Names and counts only.
          <a href="#stop-verzoeken"
            style={{ display: 'block', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px', padding: '16px 20px', marginBottom: '24px', textDecoration: 'none' }}>
            <span style={{ display: 'block', color: '#B91C1C', fontWeight: 800, fontSize: '15px' }}>Action needed</span>
            {stopActie.open.map(naam => (
              <span key={`open-${naam}`} style={{ display: 'block', color: '#7F1D1D', fontSize: '13px', marginTop: '2px', overflowWrap: 'anywhere' }}>{stopOpenTekst(naam, wedstrijd.naam)}</span>
            ))}
            {stopActie.gestopt.map(s => (
              <span key={`gestopt-${s.naam}`} style={{ display: 'block', color: '#7F1D1D', fontSize: '13px', marginTop: '2px', overflowWrap: 'anywhere' }}>{stopGestoptTekst(s.naam, s.aantal)}</span>
            ))}
          </a>
        )}

        {wedstrijd.status === 'Actief' && (stopSpelers.length > 0 || stopMelding) && (
          <StopPaneel wedstrijdId={id} spelers={stopSpelers} primaryColor={primaryColor} isDemo={isDemo}
            melding={stopMelding} setMelding={setStopMelding} onGewijzigd={naStopAfhandeling} />
        )}

        {wedstrijd.status === 'Actief' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '16px', marginBottom: '24px' }}>
            {[
              { href: `/beheer/wedstrijden/${id}/schema`, icon: '📋', title: 'Schedule', desc: 'View all rounds' },
              { href: `/beheer/wedstrijden/${id}/stand`, icon: '🏆', title: 'Standings', desc: 'Recalculate & view' },
              { href: `/stand/${id}`, icon: '🌐', title: 'Public page', desc: 'Standings + schedule' },
            ].map(item => (
              <a key={item.href} href={item.href} style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '10px', padding: '20px', textDecoration: 'none', display: 'block' }}>
                <div style={{ fontSize: '24px', marginBottom: '8px' }}>{item.icon}</div>
                <div style={{ color: primaryColor, fontWeight: 700, fontSize: '14px', marginBottom: '4px' }}>{item.title}</div>
                <div style={{ color: '#9CA3AF', fontSize: '12px' }}>{item.desc}</div>
              </a>
            ))}
          </div>
        )}

        {bericht && <div style={{ background: '#DCFCE7', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px', color: '#166534', fontSize: '14px', fontWeight: 600 }}>{bericht}</div>}
        {fout && <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px', color: '#DC2626', fontSize: '14px' }}>⚠ {fout}</div>}

        <form onSubmit={slaInstellingenOp} style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h2 style={{ color: primaryColor, fontWeight: 800, fontSize: '15px', margin: 0 }}>Settings</h2>
            {!isConcept && <span style={{ color: '#9CA3AF', fontSize: '12px' }}>Only the name, the group chat link and the public missed-rounds setting can be changed after the competition has started</span>}
          </div>
          <WedstrijdInstellingenVelden
            waarden={instellingen}
            onChange={(veld, waarde) => { setInstellingen(prev => pasVeldAan(prev, veld, waarde)); setBericht('') }}
            alleenLezen={!isConcept || isDemo}
            bestaandeRondes={bestaandeRondes}
            publiekAlleenLezen={isDemo}
            naam={naam}
            onNaamChange={waarde => { setNaam(waarde); setBericht('') }}
            naamAlleenLezen={isDemo}
            primaryColor={primaryColor}
          />
          {!isDemo && (
            <button type="submit" disabled={opslaan} style={{ marginTop: '20px', background: '#1F5C99', color: '#ffffff', padding: '10px 24px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}>
              {opslaan ? 'Saving...' : 'Save settings'}
            </button>
          )}
        </form>

        <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', overflow: 'hidden' }}>
          <div style={{ padding: '16px 24px', borderBottom: '1px solid #F3F4F6', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ color: primaryColor, fontWeight: 800, fontSize: '15px', margin: 0 }}>Participants</h2>
            <span style={{ color: isConcept && vol ? '#16A34A' : '#9CA3AF', fontSize: '13px', fontWeight: 600 }}>
              {isConcept ? `${bevestigdeActieven.length} of ${maxDeelnemers} places` : `${bevestigdeActieven.length} participants`}
            </span>
          </div>

          {isConcept ? (
            <>
              {/* Current participants; each can be removed on its own (one row in deelnames). */}
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {deelnemersGesorteerd.length === 0 && (
                  <li style={{ padding: '12px 24px', color: '#9CA3AF', fontSize: '14px' }}>No participants yet. Invite players below.</li>
                )}
                {deelnemersGesorteerd.map((d, i) => (
                  <li key={d.id} style={{ borderBottom: '1px solid #F9FAFB', background: i % 2 === 0 ? '#ffffff' : '#FAFAFA' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 24px', flexWrap: 'wrap' }}>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontWeight: 600, color: primaryColor, fontSize: '14px' }}>{d.spelers?.voornaam} {d.spelers?.achternaam}</span>
                        {d.spelers?.email && <span style={{ display: 'block', color: '#9CA3AF', fontSize: '12px', overflowWrap: 'anywhere' }}>{d.spelers.email}</span>}
                      </span>
                      <NiveauBadge status={niveaus.get(d.speler_id)} />
                      {d.spelers?.status && d.spelers.status !== 'Actief' && <span style={{ color: '#9A3412', fontSize: '12px', fontWeight: 600 }}>Not active</span>}
                      {!pastBijSoort(d.spelers?.geslacht, soort) && <span style={{ color: '#DC2626', fontSize: '12px', fontWeight: 600 }}>Does not fit {competitieSoortLabel(soort)}</span>}
                      <span style={{ color: '#9CA3AF', fontSize: '12px' }}>{geslachtLabel(d.spelers?.geslacht)}</span>
                      {!isDemo && (
                        <button onClick={() => { setVerwijderVraag(d.speler_id); setFout(''); setBericht('') }} disabled={opslaan || verwijderVraag !== null} style={{ background: 'transparent', border: '1px solid #FECACA', color: '#DC2626', padding: '4px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                          Remove
                        </button>
                      )}
                    </div>
                    {verwijderVraag === d.speler_id && (
                      <div style={{ padding: '0 24px 12px' }}>
                        <Bevestiging
                          vraag={`Remove ${volledigeNaam(d.spelers)} from this competition?`}
                          competitie={wedstrijd.naam}
                          details="Only this participant is removed. You can invite the player again later."
                          bezig={opslaan}
                          gevaarlijk
                          onBevestig={() => trekIn(d.speler_id, true)}
                          onAnnuleer={() => setVerwijderVraag(null)}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>

              {/* Invite players of the organization by email. Only players who fit the type are listed; participants are not. */}
              <div id="uitnodigen" style={{ padding: '16px 24px', borderTop: '1px solid #F3F4F6', background: '#F9FAFB' }}>
                <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '14px', margin: '0 0 4px 0' }}>Invite players</h3>
                <p style={{ color: '#6B7280', fontSize: '12px', margin: 0 }}>
                  Each selected player gets an invitation by email and becomes a participant after accepting. Up to {MAX_UITNODIGINGEN_PER_KEER} at a time.
                  {vol ? ' The competition is full: players who accept now go on the waiting list.' : ''}
                </p>
                <p style={{ color: '#6B7280', fontSize: '12px', margin: '4px 0 0 0' }}>Players without a level can add it in their profile when they accept the invitation.</p>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '12px', flexWrap: 'wrap' }}>
                  <input type="search" value={zoekterm} onChange={e => setZoekterm(e.target.value)} placeholder="Search by name or email" aria-label="Search players by name or email"
                    style={{ flex: '1 1 220px', minWidth: 0, padding: '8px 12px', border: '1px solid #E5E7EB', borderRadius: '8px', fontSize: '14px', background: '#ffffff', color: primaryColor }} />
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#6B7280', fontSize: '12px' }}>
                    Sort by
                    <select value={sortering} onChange={e => setSortering(e.target.value === 'niveau' ? 'niveau' : 'naam')}
                      style={{ padding: '6px 8px', border: '1px solid #E5E7EB', borderRadius: '8px', fontSize: '13px', background: '#ffffff', color: primaryColor }}>
                      <option value="naam">Name</option>
                      <option value="niveau">Level</option>
                    </select>
                  </label>
                  <span style={{ color: '#6B7280', fontSize: '12px' }}>{zichtbareSpelers.length} of {uitnodigbareSpelers.length} players</span>
                </div>
              </div>
              <div>
                {zichtbareSpelers.length === 0 && (
                  <p style={{ padding: '12px 24px', margin: 0, color: '#9CA3AF', fontSize: '14px' }}>
                    {zoekterm.trim() ? `No players match "${zoekterm.trim()}".` : 'No players to invite.'}
                  </p>
                )}
                {zichtbareSpelers.map((speler, i) => {
                  const gekozen = geselecteerd.has(speler.id)
                  const past = pastBijSoort(speler.geslacht, soort)
                  const { label, vast } = spelerStatus(speler)
                  const uit = isDemo || vast || uitnodigen
                  const resultaat = resultaten.get(speler.id)
                  // An open, waiting-list or accepted invitation can be withdrawn (the player can then be invited again).
                  // Accepted players without a participation are in this list; real participants are not (they have Remove).
                  const uitStatus = uitnodigingen.get((speler.email ?? '').trim().toLowerCase())
                  const kanIntrekken = !isDemo && (uitStatus === 'open' || uitStatus === 'wachtlijst' || uitStatus === 'geaccepteerd')
                  // Only with a free place (the server says so: Concept, not demo/test), never in demo.
                  const wachtlijstId = uitStatus === 'wachtlijst' ? wachtlijstIds.get((speler.email ?? '').trim().toLowerCase()) : undefined
                  const kanToevoegen = !isDemo && isConcept && !vol && plaatsVrij !== null && !!wachtlijstId
                  return (
                    <div key={speler.id}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 24px', borderBottom: '1px solid #F9FAFB', background: i % 2 === 0 ? '#ffffff' : '#FAFAFA', cursor: uit ? 'default' : 'pointer', opacity: vast ? 0.6 : 1, flexWrap: 'wrap' }}>
                      <input type="checkbox" checked={gekozen} onChange={() => toggleSpeler(speler.id)} disabled={uit} style={{ width: '16px', height: '16px', accentColor: '#1F5C99' }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontWeight: 600, color: primaryColor, fontSize: '14px' }}>{speler.voornaam} {speler.achternaam}</span>
                        {speler.email && <span style={{ display: 'block', color: '#9CA3AF', fontSize: '12px', overflowWrap: 'anywhere' }}>{speler.email}</span>}
                      </span>
                      {resultaat && <span style={{ color: resultaat.ok ? '#166534' : '#9A3412', fontSize: '12px', fontWeight: 600 }}>{resultaat.tekst}</span>}
                      {label && <span style={{ background: '#EEF2FF', color: '#3730A3', padding: '1px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: 600 }}>{label}</span>}
                      <NiveauBadge status={niveaus.get(speler.id)} />
                      {!past && <span style={{ color: '#DC2626', fontSize: '12px', fontWeight: 600 }}>Does not fit {competitieSoortLabel(soort)}</span>}
                      <span style={{ color: '#9CA3AF', fontSize: '12px' }}>{geslachtLabel(speler.geslacht)}</span>
                      {kanToevoegen && (
                        <button type="button" onClick={e => { e.preventDefault(); setToevoegVraag(speler.id); setVerwijderVraag(null); setFout(''); setBericht('') }} disabled={opslaan || toevoegVraag !== null}
                          style={{ background: 'transparent', border: '1px solid #BBF7D0', color: '#166534', padding: '4px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                          Add as participant
                        </button>
                      )}
                      {kanIntrekken && (
                        <button type="button" onClick={e => { e.preventDefault(); setVerwijderVraag(speler.id); setToevoegVraag(null); setFout(''); setBericht('') }} disabled={opslaan || verwijderVraag !== null} style={{ background: 'transparent', border: '1px solid #FECACA', color: '#DC2626', padding: '4px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                          Withdraw
                        </button>
                      )}
                    </label>
                    {toevoegVraag === speler.id && wachtlijstId && (
                      <div style={{ padding: '0 24px 12px' }}>
                        <Bevestiging
                          vraag={`Add ${volledigeNaam(speler)} as a participant?`}
                          competitie={wedstrijd.naam}
                          details="The player moves from the waiting list into the competition and gets an email."
                          bevestigTekst="Add as participant"
                          bezig={opslaan}
                          onBevestig={() => voegToeVanWachtlijst(speler, wachtlijstId)}
                          onAnnuleer={() => setToevoegVraag(null)}
                        />
                      </div>
                    )}
                    {verwijderVraag === speler.id && (
                      <div style={{ padding: '0 24px 12px' }}>
                        <Bevestiging
                          vraag={`Withdraw the invitation for ${volledigeNaam(speler)}?`}
                          competitie={wedstrijd.naam}
                          details="The invitation link stops working. You can invite the player again later."
                          bezig={opslaan}
                          gevaarlijk
                          onBevestig={() => trekIn(speler.id, false)}
                          onAnnuleer={() => setVerwijderVraag(null)}
                        />
                      </div>
                    )}
                    </div>
                  )
                })}
              </div>
              {!isDemo && (
                <div style={{ padding: '16px 24px', borderTop: '1px solid #F3F4F6', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                  <button onClick={nodigUit} disabled={uitnodigen || aantalGeselecteerd === 0} style={{ background: '#1F5C99', color: '#ffffff', padding: '10px 24px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '14px', cursor: uitnodigen || aantalGeselecteerd === 0 ? 'default' : 'pointer', opacity: aantalGeselecteerd === 0 ? 0.6 : 1 }}>
                    {uitnodigen ? 'Sending...' : `Invite selected (${aantalGeselecteerd})`}
                  </button>
                  <button onClick={() => { setGeselecteerd(new Set()); setFout(''); setBericht('') }} disabled={uitnodigen} style={{ background: 'transparent', border: 'none', color: '#9CA3AF', fontSize: '14px', cursor: 'pointer' }}>
                    Clear selection
                  </button>
                </div>
              )}
            </>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {bevestigdeActieven.length === 0 && (
                <li style={{ padding: '12px 24px', color: '#9CA3AF', fontSize: '14px' }}>No participants.</li>
              )}
              {[...bevestigdeActieven]
                .sort((a, b) => (a.spelers?.achternaam ?? '').localeCompare(b.spelers?.achternaam ?? ''))
                .map((d, i) => (
                  <li key={d.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 24px', borderBottom: '1px solid #F9FAFB', background: i % 2 === 0 ? '#ffffff' : '#FAFAFA', flexWrap: 'wrap' }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 600, color: primaryColor, fontSize: '14px' }}>{d.spelers?.voornaam} {d.spelers?.achternaam}</span>
                      {d.spelers?.email && <span style={{ display: 'block', color: '#9CA3AF', fontSize: '12px', overflowWrap: 'anywhere' }}>{d.spelers.email}</span>}
                    </span>
                    <NiveauBadge status={niveaus.get(d.speler_id)} />
                    {!pastBijSoort(d.spelers?.geslacht, soort) && <span style={{ color: '#DC2626', fontSize: '12px', fontWeight: 600 }}>Does not fit {competitieSoortLabel(soort)}</span>}
                    <span style={{ color: '#9CA3AF', fontSize: '12px' }}>{geslachtLabel(d.spelers?.geslacht)}</span>
                  </li>
                ))}
            </ul>
          )}
        </div>

      </div>
    </div>
  )
}

// Players who asked to leave (open requests) and stopped players (handled) with their remaining matches. The reason
// is shown only here, on this admin page. Per open request: confirm that the player stopped, or ask them to stay.
function StopPaneel({ wedstrijdId, spelers, primaryColor, isDemo, melding, setMelding, onGewijzigd }: {
  wedstrijdId: string; spelers: StopSpeler[]; primaryColor: string; isDemo: boolean
  melding: { ok: boolean; tekst: string } | null
  setMelding: (melding: { ok: boolean; tekst: string } | null) => void
  onGewijzigd: () => Promise<void>
}) {
  // The open inline confirmation: which request and which action.
  const [vraag, setVraag] = useState<{ verzoekId: string; actie: 'bevestigen' | 'afwijzen' } | null>(null)
  const [bezig, setBezig] = useState(false)

  async function handelAf(s: StopSpeler, actie: 'bevestigen' | 'afwijzen') {
    if (isDemo || bezig) return
    setBezig(true); setMelding(null)
    const uitkomst = await handelStopVerzoekAf(wedstrijdId, s.verzoek_id, actie)
    if (uitkomst.ok) {
      const mailTekst = uitkomst.mail === 'niet_verstuurd' ? ' The e-mail to the player could not be sent.' : ''
      setMelding({
        ok: true,
        tekst: actie === 'bevestigen'
          ? (s.resterend.length > 0
            ? `${s.naam} stopped. Their remaining matches are listed under Stopped players.${mailTekst}`
            : `${s.naam} stopped.${mailTekst}`)
          : `${s.naam} was asked to stay in this competition.`,
      })
    } else {
      setMelding({ ok: false, tekst: uitkomst.fout })
    }
    setVraag(null)
    // Also after an error: another call may have handled the request already.
    await onGewijzigd()
    setBezig(false)
  }

  const knop = (kleur: string): React.CSSProperties => ({
    background: 'transparent', border: `1px solid ${kleur}`, color: kleur, padding: '6px 12px', borderRadius: '6px',
    fontSize: '13px', fontWeight: 700, cursor: 'pointer', maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'left',
  })

  const groep = (titel: string, lijst: StopSpeler[]) => lijst.length > 0 && (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '14px', margin: 0 }}>{titel}</h3>
      {lijst.map(s => (
        <div key={s.speler_id} style={{ border: '1px solid #FDE68A', background: '#FFFBEB', borderRadius: '8px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
          <span style={{ fontWeight: 700, color: primaryColor, fontSize: '14px', overflowWrap: 'anywhere' }}>{s.naam}</span>
          {s.status === 'open' && s.aangevraagd_op && <span style={{ color: '#6B7280', fontSize: '12px' }}>Asked on {datumKort(s.aangevraagd_op)}</span>}
          {s.status === 'open' && s.reden && (
            <span style={{ color: '#374151', fontSize: '13px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>Reason: {s.reden}</span>
          )}
          <span style={{ color: '#854D0E', fontSize: '13px', fontWeight: 600 }}>
            {s.resterend.length} {s.resterend.length === 1 ? 'match' : 'matches'} without a result
          </span>
          {s.resterend.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {s.resterend.map(m => (
                <li key={m.groep_id} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: '13px', color: '#374151' }}>
                  <span>Round {m.ronde_nummer} ({rondeStatusLabel(m.ronde_status)}), match {m.baan_nummer}{m.captain ? ', captain' : ''}</span>
                  <a href={`/beheer/wedstrijden/${wedstrijdId}/rondes/${m.ronde_id}#match-${m.groep_id}`} style={{ color: '#1F5C99', fontWeight: 700, textDecoration: 'underline' }}>Open round</a>
                </li>
              ))}
            </ul>
          )}
          {s.status === 'open' && !isDemo && (
            vraag?.verzoekId === s.verzoek_id ? (
              vraag.actie === 'bevestigen' ? (
                <Bevestiging
                  vraag={`Confirm that ${s.naam} stopped?`}
                  details={"Their results so far stay in the standings. Their remaining matches still need a substitute or an absent result, which you arrange per round."}
                  bevestigTekst="Confirm"
                  bezig={bezig}
                  onBevestig={() => handelAf(s, 'bevestigen')}
                  onAnnuleer={() => setVraag(null)}
                />
              ) : (
                <Bevestiging
                  vraag={`Ask ${s.naam} to stay?`}
                  details={`The request is declined. ${s.naam} stays a participant and sees this on their profile.`}
                  bevestigTekst="Ask to stay"
                  bezig={bezig}
                  onBevestig={() => handelAf(s, 'afwijzen')}
                  onAnnuleer={() => setVraag(null)}
                />
              )
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
                <button type="button" disabled={bezig || vraag !== null} style={knop('#B91C1C')}
                  onClick={() => { setVraag({ verzoekId: s.verzoek_id, actie: 'bevestigen' }); setMelding(null) }}>
                  Confirm that {s.naam} stopped
                </button>
                <button type="button" disabled={bezig || vraag !== null} style={knop('#1F5C99')}
                  onClick={() => { setVraag({ verzoekId: s.verzoek_id, actie: 'afwijzen' }); setMelding(null) }}>
                  Ask {s.naam} to stay
                </button>
              </div>
            )
          )}
        </div>
      ))}
    </div>
  )
  return (
    <div id="stop-verzoeken" style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '20px 24px', marginBottom: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {melding && (
        <div role={melding.ok ? 'status' : 'alert'} style={melding.ok
          ? { background: '#DCFCE7', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '10px 14px', color: '#166534', fontSize: '14px', fontWeight: 600, overflowWrap: 'anywhere' }
          : { background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '10px 14px', color: '#DC2626', fontSize: '14px', overflowWrap: 'anywhere' }}>
          {melding.ok ? '✓ ' : '⚠ '}{melding.tekst}
        </div>
      )}
      {groep('Players who asked to leave', spelers.filter(s => s.status === 'open'))}
      {groep('Stopped players', spelers.filter(s => s.status === 'afgehandeld'))}
    </div>
  )
}
