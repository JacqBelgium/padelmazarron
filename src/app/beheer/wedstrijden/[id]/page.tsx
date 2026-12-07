'use client'

import React, { useEffect, useState } from 'react'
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
import { aantalRondesVan, legeInstellingen, naarPayload, pasVeldAan, waardenUitWedstrijd, wedstrijdSamenvatting, type InstellingenWaarden } from '@/lib/wedstrijd-instellingen'

type DeelnameMetSpeler = Deelname & {
  spelers: { voornaam: string; achternaam: string; geslacht: string; status: string } | null
}

type GenereerAntwoord = { status: number; data: { fout?: string; rondes?: number; wedstrijden_per_ronde?: number; einddatum?: string } }

export default function WedstrijdBeheerPage() {
  const [wedstrijd, setWedstrijd] = useState<Wedstrijd | null>(null)
  const [alleSpelers, setAlleSpelers] = useState<Speler[]>([])
  const [deelnames, setDeelnames] = useState<DeelnameMetSpeler[]>([])
  const [geselecteerd, setGeselecteerd] = useState<Set<string>>(new Set())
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
  const params = useParams()
  const supabase = createClient()
  const { primaryColor, secondaryColor, naam: organisatieNaam } = useTenantContext()
  const { isDemo } = useDemo()
  const id = params.id as string

  useEffect(() => { laadData() }, [])

  async function laadData() {
    const [{ data: w }, { data: d }, { count: rondesAantal }, { data: groepen }] = await Promise.all([
      supabase.from('wedstrijden').select('*').eq('id', id).single(),
      supabase.from('deelnames').select('*, spelers(voornaam, achternaam, geslacht, status)').eq('wedstrijd_id', id),
      supabase.from('rondes').select('id', { count: 'exact', head: true }).eq('wedstrijd_id', id),
      supabase.from('groepen').select('status, rondes!inner(wedstrijd_id), sets(games_team1, games_team2)').eq('rondes.wedstrijd_id', id),
    ])
    // Player picker: only active (not blocked) players of the competition's own organization.
    const { data: s } = w
      ? await supabase.from('spelers').select('*').eq('club_id', w.club_id).eq('status', 'Actief').order('achternaam')
      : { data: [] }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setHeeftUitslagen(((groepen ?? []) as any[]).some(g =>
      (g.status && g.status !== 'gepland')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      || (g.sets ?? []).some((set: any) => set.games_team1 !== null || set.games_team2 !== null)))
    setBestaandeRondes(rondesAantal ?? 0)
    setWedstrijd(w)
    if (w) { setInstellingen(waardenUitWedstrijd(w)); setNaam(w.naam ?? '') }
    setAlleSpelers(s ?? [])
    setDeelnames((d ?? []) as DeelnameMetSpeler[])
    setGeselecteerd(new Set((d ?? []).map((x: Deelname) => x.speler_id)))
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

  function toggleSpeler(sid: string) {
    if (!isConcept || isDemo) return
    setGeselecteerd(prev => {
      const n = new Set(prev)
      if (n.has(sid)) n.delete(sid)
      else if (n.size < maxDeelnemers) n.add(sid)
      return n
    })
    setFout(''); setBericht('')
  }

  async function handleKlaar() {
    if (isDemo || !isConcept) return
    const aantal = geselecteerd.size
    if (aantal === 0) { setFout('Select at least one player.'); return }
    if (aantal > maxDeelnemers) { setFout(`You can select at most ${maxDeelnemers} players.`); return }
    // Only players who fit the competition type can be saved as participants.
    const nietPassend = alleSpelers.filter(s => geselecteerd.has(s.id) && !pastBijSoort(s.geslacht, soort)).map(volledigeNaam)
    const melding = nietPassendBericht(nietPassend, soort)
    if (melding) { setFout(`${melding} Remove them from the selection.`); return }
    setOpslaan(true); setFout(''); setBericht('')
    await supabase.from('deelnames').delete().eq('wedstrijd_id', id)
    const nieuweDeelnames = [...geselecteerd].map(speler_id => ({
      wedstrijd_id: id, speler_id, uitnodiging_status: 'bevestigd' as const,
    }))
    const { error } = await supabase.from('deelnames').insert(nieuweDeelnames)
    if (error) { setFout(`Error: ${error.message}`) }
    else { setBericht(`✓ ${aantal} participants saved!`); await laadData() }
    setOpslaan(false)
  }

  async function slaInstellingenOp(e: React.FormEvent) {
    e.preventDefault()
    if (isDemo) return
    setFout(''); setBericht('')
    // Same rule as when creating: the name is required (no length limit there either).
    if (!naam.trim()) { setFout('Enter a competition name.'); return }

    // After the start only the name and showing F publicly can change; the duration, total and forfeit
    // games are read-only and not written.
    if (!isConcept) {
      setOpslaan(true)
      const { error } = await supabase.from('wedstrijden').update({ naam, toon_forfaits_publiek: instellingen.toonForfaitsPubliek }).eq('id', id)
      if (error) setFout(`Error: ${error.message}`)
      else { setBericht('✓ Settings saved.'); await laadData() }
      setOpslaan(false)
      return
    }

    const resultaat = naarPayload(instellingen)
    if ('fout' in resultaat) { setFout(resultaat.fout); return }
    if (geselecteerd.size > resultaat.payload.max_deelnemers) {
      setFout(`${geselecteerd.size} players are selected; remove some before lowering the maximum to ${resultaat.payload.max_deelnemers}.`)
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
  const vol = aantalGeselecteerd >= maxDeelnemers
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
            {!isConcept && <span style={{ color: '#9CA3AF', fontSize: '12px' }}>Only the name and the public missed-rounds setting can be changed after the competition has started</span>}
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
              {isConcept ? `${aantalGeselecteerd} of ${maxDeelnemers} places` : `${bevestigdeActieven.length} participants`}
            </span>
          </div>

          {isConcept ? (
            <>
              <div>
                {/* Only players who fit the type; a selected player who does not fit stays visible (marked) so it can be removed. */}
                {alleSpelers.filter(speler => pastBijSoort(speler.geslacht, soort) || geselecteerd.has(speler.id)).map((speler, i) => {
                  const gekozen = geselecteerd.has(speler.id)
                  const past = pastBijSoort(speler.geslacht, soort)
                  const uit = isDemo || (!gekozen && vol)
                  return (
                    <label key={speler.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 24px', borderBottom: '1px solid #F9FAFB', background: i % 2 === 0 ? '#ffffff' : '#FAFAFA', cursor: uit ? 'default' : 'pointer', opacity: uit && !gekozen ? 0.5 : 1 }}>
                      <input type="checkbox" checked={gekozen} onChange={() => toggleSpeler(speler.id)} disabled={uit} style={{ width: '16px', height: '16px', accentColor: '#1F5C99' }} />
                      <span style={{ fontWeight: 600, color: primaryColor, fontSize: '14px', flex: 1 }}>{speler.voornaam} {speler.achternaam}</span>
                      {!past && <span style={{ color: '#DC2626', fontSize: '12px', fontWeight: 600 }}>Does not fit {competitieSoortLabel(soort)}</span>}
                      <span style={{ color: '#9CA3AF', fontSize: '12px' }}>{geslachtLabel(speler.geslacht)}</span>
                    </label>
                  )
                })}
              </div>
              {!isDemo && (
                <div style={{ padding: '16px 24px', borderTop: '1px solid #F3F4F6', display: 'flex', gap: '12px' }}>
                  <button onClick={handleKlaar} disabled={opslaan || aantalGeselecteerd === 0} style={{ background: '#1F5C99', color: '#ffffff', padding: '10px 24px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}>
                    {opslaan ? 'Saving...' : `Save participants (${aantalGeselecteerd})`}
                  </button>
                  <button onClick={() => { setGeselecteerd(new Set()); setFout(''); setBericht('') }} style={{ background: 'transparent', border: 'none', color: '#9CA3AF', fontSize: '14px', cursor: 'pointer' }}>
                    Clear all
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
                  <li key={d.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 24px', borderBottom: '1px solid #F9FAFB', background: i % 2 === 0 ? '#ffffff' : '#FAFAFA' }}>
                    <span style={{ fontWeight: 600, color: primaryColor, fontSize: '14px', flex: 1 }}>{d.spelers?.voornaam} {d.spelers?.achternaam}</span>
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
