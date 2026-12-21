'use client'

import React from 'react'
import {
  FORFAIT_GAMES_MAX,
  FORFAIT_GAMES_MIN,
  MAX_DEELNEMERS_OPTIES,
  RONDE_DUUR_MAX,
  RONDE_DUUR_MIN,
  SPEELDUUR_KEUZES,
  TOTAAL_GAMES_MAX,
  TOTAAL_GAMES_MIN,
  berekenEinddatum,
  effectieveRondes,
  type InstellingenWaarden,
} from '@/lib/wedstrijd-instellingen'
import { COMPETITIE_SOORTEN } from '@/lib/competitie-soort'
import { competitieSoortLabel } from '@/lib/labels'
import type { CompetitieSoort } from '@/types/database'

type Props = {
  waarden: InstellingenWaarden
  // Pages apply the change with pasVeldAan, which also handles the duration suggestions.
  onChange: <K extends keyof InstellingenWaarden>(veld: K, waarde: InstellingenWaarden[K]) => void
  // All settings except the name, the public missed-rounds checkbox and the group chat link (read-only after the start and in demo).
  alleenLezen?: boolean
  // The public missed-rounds checkbox and the group chat link can stay editable while the other settings are read-only.
  publiekAlleenLezen?: boolean
  // Number of rounds that already exist; when above 0 the summary shows it instead of the computed number.
  bestaandeRondes?: number
  // Optional competition name field (competition page). It can stay editable after the start.
  naam?: string
  onNaamChange?: (naam: string) => void
  naamAlleenLezen?: boolean
  primaryColor: string
}

// In the order in which the labels appear on the page.
const NOTITIES = [
  'How long each round lasts. End date = start date + rounds x days per round - 1. The dates are a plan: a round opens earlier as soon as the previous round is complete, and you close each round yourself.',
  'How many rounds are played. Automatic plays the full schedule (number of players minus 1), in which every player partners every other player once. Fewer rounds give a shorter schedule.',
  'Choose 60 or 90 minutes. This suggests the total games and the forfait games. It cannot be changed after the competition has started.',
  'Every match is played to this total, for example 10-14 out of 24. When you enter one score, the other is filled in. You get a warning when the scores do not add up, but you can still save. It cannot be changed after the start.',
  'When a team does not show up, the other team gets this number of games. The default is half of the total. It cannot be changed after the start; on the round page you can still adjust it for a single match.',
  'Men: only players with gender Man. Women: only Woman. Everyone: all players, including Other. You can always widen it to Everyone; you can only restrict it when every confirmed participant fits. It cannot be changed after the start.',
]

// Superscript link to note n in the Notes block below the fields.
function Noot({ n }: { n: number }) {
  return (
    <sup style={{ marginLeft: '2px' }}>
      <a href={`#note-${n}`} id={`note-ref-${n}`} aria-label={`Note ${n}`} style={{ color: '#1F5C99', textDecoration: 'none', fontSize: '10px', fontWeight: 700 }}>{n}</a>
    </sup>
  )
}

// Settings fields with a read-only summary of the number of rounds and the computed end date.
export default function WedstrijdInstellingenVelden({ waarden, onChange, alleenLezen = false, publiekAlleenLezen = alleenLezen, bestaandeRondes = 0, naam, onNaamChange, naamAlleenLezen = alleenLezen, primaryColor }: Props) {
  const inputStyle = {
    width: '100%', padding: '12px 16px',
    border: '1px solid #E5E7EB', borderRadius: '8px',
    fontSize: '15px', outline: 'none', boxSizing: 'border-box' as const,
    background: alleenLezen ? '#F9FAFB' : '#ffffff', color: primaryColor,
  }
  const labelStyle = { display: 'block', color: '#374151', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }
  // Each grid cell puts its input at the bottom, so a label that wraps never pushes one input out of line.
  const cel = { display: 'flex', flexDirection: 'column' as const, justifyContent: 'flex-end', minWidth: 0 }
  const optioneel = <span style={{ color: '#9CA3AF', fontWeight: 400 }}>(optional)</span>

  const max = Number(waarden.maxDeelnemers) || 0
  // Allowed values: 1 to max - 1 (same rule as the validation). A stored value outside that range
  // (e.g. after lowering the maximum) stays visible so the validation message makes sense.
  const rondeOpties = Array.from({ length: Math.max(0, max - 1) }, (_, i) => i + 1)
  const huidig = Number(waarden.aantalRondes.trim())
  if (waarden.aantalRondes.trim() && Number.isInteger(huidig) && !rondeOpties.includes(huidig)) rondeOpties.push(huidig)
  const rondes = bestaandeRondes > 0 ? bestaandeRondes : effectieveRondes(waarden)
  const einddatum = berekenEinddatum(waarden)

  // Duration: 60 and 90, plus a stored other value so nothing is lost; 'Not set' while there is no value.
  const duurOpties = [...new Set([...SPEELDUUR_KEUZES, ...[waarden.opgeslagenSpeelduur, waarden.speelduurMinuten].filter(Boolean).map(Number)])]
    .filter(n => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b)

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '24px', alignItems: 'flex-start' }}>
      <div style={{ flex: '1 1 320px', minWidth: 0 }}>
        {naam !== undefined && (
          <div style={{ marginBottom: '20px' }}>
            <label style={labelStyle} htmlFor="wedstrijd_naam">Competition name</label>
            <input id="wedstrijd_naam" type="text" value={naam} onChange={e => onNaamChange?.(e.target.value)}
              style={{ ...inputStyle, background: naamAlleenLezen ? '#F9FAFB' : '#ffffff' }} required disabled={naamAlleenLezen} />
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '16px', marginBottom: '20px' }}>
          <div style={cel}>
            <label style={labelStyle} htmlFor="datum_van">Start date</label>
            <input id="datum_van" type="date" value={waarden.datumVan} onChange={e => onChange('datumVan', e.target.value)} style={inputStyle} required disabled={alleenLezen} />
          </div>
          <div style={cel}>
            <label style={labelStyle} htmlFor="max_deelnemers">Max participants</label>
            <select id="max_deelnemers" value={waarden.maxDeelnemers} onChange={e => onChange('maxDeelnemers', e.target.value)} style={inputStyle} disabled={alleenLezen}>
              {MAX_DEELNEMERS_OPTIES.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div style={cel}>
            <label style={labelStyle} htmlFor="ronde_duur_dagen">Round length (days)<Noot n={1} /></label>
            <input id="ronde_duur_dagen" type="number" min={RONDE_DUUR_MIN} max={RONDE_DUUR_MAX} step={1} value={waarden.rondeDuurDagen} onChange={e => onChange('rondeDuurDagen', e.target.value)} style={inputStyle} required disabled={alleenLezen} />
          </div>
          <div style={cel}>
            <label style={labelStyle} htmlFor="aantal_rondes">Number of rounds<Noot n={2} /></label>
            <select id="aantal_rondes" value={waarden.aantalRondes.trim()} onChange={e => onChange('aantalRondes', e.target.value)} style={inputStyle} disabled={alleenLezen}>
              {/* Empty value = automatic (participants minus 1), exactly like the empty field before. */}
              <option value="">{max > 1 ? `Automatic (${max - 1} rounds)` : 'Automatic'}</option>
              {rondeOpties.map(n => <option key={n} value={String(n)}>{n === 1 ? '1 round' : `${n} rounds`}</option>)}
            </select>
          </div>
          <div style={cel}>
            <label style={labelStyle} htmlFor="speelduur_minuten">Match duration<Noot n={3} /></label>
            <select id="speelduur_minuten" value={waarden.speelduurMinuten} onChange={e => onChange('speelduurMinuten', e.target.value)} style={inputStyle} required disabled={alleenLezen}>
              {waarden.speelduurMinuten === '' && <option value="">Not set</option>}
              {duurOpties.map(n => <option key={n} value={String(n)}>{n} minutes</option>)}
            </select>
          </div>
          <div style={cel}>
            <label style={labelStyle} htmlFor="games_per_wedstrijd">Total games per match<Noot n={4} /></label>
            {waarden.legacy ? (
              // Legacy competition: no total ('free'), and none is ever written.
              <input id="games_per_wedstrijd" type="text" value="Free (no total)" readOnly disabled style={{ ...inputStyle, background: '#F9FAFB' }} />
            ) : (
              <input id="games_per_wedstrijd" type="number" min={TOTAAL_GAMES_MIN} max={TOTAAL_GAMES_MAX} step={1} value={waarden.gamesPerWedstrijd} onChange={e => onChange('gamesPerWedstrijd', e.target.value)} style={inputStyle} required disabled={alleenLezen} />
            )}
          </div>
          <div style={cel}>
            <label style={labelStyle} htmlFor="forfait_games">Forfait games<Noot n={5} /></label>
            <input id="forfait_games" type="number" min={FORFAIT_GAMES_MIN} max={waarden.legacy ? FORFAIT_GAMES_MAX : Math.min(FORFAIT_GAMES_MAX, Number(waarden.gamesPerWedstrijd) || FORFAIT_GAMES_MAX)} step={1} value={waarden.forfaitGames} onChange={e => onChange('forfaitGames', e.target.value)} style={inputStyle} required disabled={alleenLezen} />
          </div>
          <div style={cel}>
            <label style={labelStyle} htmlFor="competitie_soort">Who can take part<Noot n={6} /></label>
            <select id="competitie_soort" value={waarden.competitieSoort} onChange={e => onChange('competitieSoort', e.target.value as CompetitieSoort)} style={inputStyle} required disabled={alleenLezen}>
              {COMPETITIE_SOORTEN.map(soort => <option key={soort} value={soort}>{competitieSoortLabel(soort)}</option>)}
            </select>
          </div>
        </div>
        <label htmlFor="toon_forfaits_publiek" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px', color: '#374151', fontSize: '14px', cursor: publiekAlleenLezen ? 'default' : 'pointer' }}>
          <input id="toon_forfaits_publiek" type="checkbox" checked={waarden.toonForfaitsPubliek} onChange={e => onChange('toonForfaitsPubliek', e.target.checked)} disabled={publiekAlleenLezen} style={{ width: '16px', height: '16px', accentColor: '#1F5C99' }} />
          Show missed rounds (F) on the public standings and PDF
        </label>
        <div style={{ marginBottom: '20px' }}>
          <label style={labelStyle} htmlFor="groepschat_link">Group chat link {optioneel}</label>
          {/* No maxLength: it would silently cut off a pasted link; the validation reports a link that is too long. */}
          <input id="groepschat_link" type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="https://chat.whatsapp.com/..."
            value={waarden.groepschatLink} onChange={e => onChange('groepschatLink', e.target.value)} aria-describedby="groepschat_link_uitleg"
            style={{ ...inputStyle, background: publiekAlleenLezen ? '#F9FAFB' : '#ffffff' }} disabled={publiekAlleenLezen} />
          <p id="groepschat_link_uitleg" style={{ margin: '6px 0 0 0', color: '#6B7280', fontSize: '12px', lineHeight: 1.4 }}>
            Create the group in WhatsApp (or Telegram) yourself and paste the invite link. Only players who accepted their invitation will see it. Tip: turn on &apos;Approve new participants&apos;, allow only admins to edit group info, and pin the schedule and rules. Members of a WhatsApp group can see each other&apos;s phone numbers.
          </p>
        </div>
        <div>
          <label style={labelStyle} htmlFor="spelregels">Rules of play {optioneel}</label>
          <textarea id="spelregels" value={waarden.spelregels} onChange={e => onChange('spelregels', e.target.value)} rows={4} style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }} disabled={alleenLezen} />
        </div>
        <div style={{ marginTop: '20px', color: '#6B7280', fontSize: '12px', lineHeight: 1.5 }}>
          <p style={{ margin: '0 0 6px 0', fontWeight: 600 }}>Notes</p>
          <ol style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {NOTITIES.map((tekst, i) => <li key={i} id={`note-${i + 1}`}>{tekst}</li>)}
          </ol>
        </div>
      </div>

      <div style={{ flex: '0 1 220px', background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: '10px', padding: '16px' }} aria-live="polite">
        <p style={{ color: '#9CA3AF', fontSize: '12px', margin: '0 0 4px 0' }}>Rounds</p>
        <p style={{ color: primaryColor, fontWeight: 700, fontSize: '15px', margin: '0 0 12px 0' }}>{rondes ?? '—'}</p>
        <p style={{ color: '#9CA3AF', fontSize: '12px', margin: '0 0 4px 0' }}>End date</p>
        <p style={{ color: primaryColor, fontWeight: 700, fontSize: '15px', margin: 0 }}>{einddatum ?? '—'}</p>
        <p style={{ color: '#9CA3AF', fontSize: '12px', margin: '12px 0 0 0' }}>{max > 0 ? `${max / 4} matches per round` : ''}</p>
      </div>
    </div>
  )
}
