'use client'

import { FormEvent, useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useDemo } from '@/lib/useDemo'
import TenantNav from '@/components/TenantNav'
import Bevestiging from '@/components/Bevestiging'
import { useTenantContext } from '@/lib/TenantContext'
import type { Locatie } from '@/lib/locaties'

const labelStyle = { display: 'block', color: '#4B5563', fontSize: '13px', fontWeight: 700, marginBottom: '8px' }

const fieldStyle = {
  width: '100%',
  padding: '12px 16px',
  background: '#F9FAFB',
  border: '1px solid #D1D5DB',
  borderRadius: '8px',
  color: '#111827',
  fontSize: '15px',
  outline: 'none',
  boxSizing: 'border-box' as const,
}

const kaartStyle = { background: '#fff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '24px', marginBottom: '24px' }

type Formulier = {
  naam: string
  adres: string
  telefoon: string
  email: string
  contactpersoon: string
  website: string
  opmerking: string
}

const LEEG: Formulier = { naam: '', adres: '', telefoon: '', email: '', contactpersoon: '', website: '', opmerking: '' }

const VELDEN: { veld: keyof Formulier; label: string; max: number; type?: string; verplicht?: boolean; meerdereRegels?: boolean }[] = [
  { veld: 'naam', label: 'Name', max: 100, verplicht: true },
  { veld: 'adres', label: 'Address', max: 200, verplicht: true },
  { veld: 'telefoon', label: 'Phone', max: 30, type: 'tel', verplicht: true },
  { veld: 'email', label: 'Email', max: 254, type: 'email', verplicht: true },
  { veld: 'contactpersoon', label: 'Contact person', max: 100 },
  { veld: 'website', label: 'Website or booking link', max: 500 },
  { veld: 'opmerking', label: 'Note', max: 500, meerdereRegels: true },
]

function naarFormulier(l: Locatie): Formulier {
  return {
    naam: l.naam,
    adres: l.adres ?? '',
    telefoon: l.telefoon ?? '',
    email: l.email ?? '',
    contactpersoon: l.contactpersoon ?? '',
    website: l.website ?? '',
    opmerking: l.opmerking ?? '',
  }
}

async function leesFout(response: Response) {
  try {
    const data = await response.json()
    if (typeof data?.fout === 'string' && data.fout) return data.fout as string
  } catch { /* no JSON body */ }
  return 'Something went wrong. Please try again.'
}

export default function LocatiesPage() {
  const { primaryColor, secondaryColor } = useTenantContext()
  const { isDemo } = useDemo()
  const router = useRouter()
  const [laden, setLaden] = useState(true)
  const [locaties, setLocaties] = useState<Locatie[]>([])
  const [formulier, setFormulier] = useState<Formulier>(LEEG)
  const [bewerkId, setBewerkId] = useState<string | null>(null)
  const [opslaan, setOpslaan] = useState(false)
  const [verwijderVoor, setVerwijderVoor] = useState<string | null>(null)
  const [verwijderBezig, setVerwijderBezig] = useState(false)
  const [fout, setFout] = useState('')
  const [succes, setSucces] = useState('')

  const laadLocaties = useCallback(async () => {
    const response = await fetch('/api/locaties', { cache: 'no-store' })
    if (response.status === 401) { router.replace('/login'); return }
    if (!response.ok) { setFout(await leesFout(response)); return }
    const data = await response.json()
    setLocaties(Array.isArray(data.locaties) ? data.locaties : [])
  }, [router])

  useEffect(() => {
    laadLocaties()
      .catch(() => setFout('Could not load the locations.'))
      .finally(() => setLaden(false))
  }, [laadLocaties])

  function annuleerBewerken() {
    setBewerkId(null)
    setFormulier(LEEG)
  }

  // Cancel: empty form, stop editing and clear the green and red messages.
  function annuleer() {
    annuleerBewerken()
    setFout('')
    setSucces('')
  }

  function begin(locatie: Locatie) {
    setBewerkId(locatie.id)
    setFormulier(naarFormulier(locatie))
    setFout('')
    setSucces('')
    setVerwijderVoor(null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function bewaar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFout('')
    setSucces('')
    if (formulier.naam.trim().length < 2) { setFout('Name must be 2 to 100 characters.'); return }
    setOpslaan(true)
    try {
      const response = await fetch(bewerkId ? `/api/locaties/${bewerkId}` : '/api/locaties', {
        method: bewerkId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formulier),
      })
      if (!response.ok) { setFout(await leesFout(response)); return }
      setSucces(bewerkId ? 'Location saved.' : 'Location added.')
      annuleerBewerken()
      await laadLocaties()
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setOpslaan(false)
    }
  }

  async function verwijder(id: string) {
    setFout('')
    setSucces('')
    setVerwijderBezig(true)
    try {
      const response = await fetch(`/api/locaties/${id}`, { method: 'DELETE' })
      if (!response.ok) { setFout(await leesFout(response)); return }
      setSucces('Location deleted.')
      if (bewerkId === id) annuleerBewerken()
      await laadLocaties()
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setVerwijderBezig(false)
      setVerwijderVoor(null)
    }
  }

  if (laden) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
        <div style={{ color: secondaryColor }}>Loading...</div>
      </div>
    )
  }

  const schrijfUit = opslaan || isDemo

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>
      <TenantNav back={{ href: '/beheer', label: 'Dashboard' }} />

      <main style={{ maxWidth: '900px', margin: '0 auto', padding: '40px 32px' }}>
        <div style={{ background: primaryColor, borderRadius: '14px', padding: '32px', marginBottom: '24px' }}>
          <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', margin: '0 0 8px' }}>ORGANIZATION</p>
          <h1 style={{ color: '#fff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: 0 }}>Locations</h1>
        </div>

        {fout && (
          <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '12px 16px', marginBottom: '20px', color: '#B91C1C', fontSize: '14px' }}>
            {fout}
          </div>
        )}
        {succes && (
          <div role="status" style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '12px 16px', marginBottom: '20px', color: '#15803D', fontSize: '14px' }}>
            {succes}
          </div>
        )}

        <section style={{ ...kaartStyle, padding: '32px', maxWidth: '520px' }}>
          <h2 style={{ color: primaryColor, fontWeight: 800, fontSize: '15px', margin: '0 0 20px' }}>{bewerkId ? 'Edit location' : 'Add a location'}</h2>
          <form onSubmit={bewaar}>
            {VELDEN.map(({ veld, label, max, type, verplicht, meerdereRegels }) => (
              <div key={veld} style={{ marginBottom: '20px' }}>
                <label htmlFor={`locatie-${veld}`} style={labelStyle}>
                  {label}{verplicht ? ' *' : <span style={{ color: '#9CA3AF', fontWeight: 400 }}> (optional)</span>}
                </label>
                {meerdereRegels ? (
                  <textarea
                    id={`locatie-${veld}`}
                    value={formulier[veld]}
                    onChange={(e) => setFormulier({ ...formulier, [veld]: e.target.value })}
                    maxLength={max}
                    rows={3}
                    style={{ ...fieldStyle, resize: 'vertical', fontFamily: 'inherit' }}
                  />
                ) : (
                  <input
                    id={`locatie-${veld}`}
                    type={type ?? 'text'}
                    value={formulier[veld]}
                    onChange={(e) => setFormulier({ ...formulier, [veld]: e.target.value })}
                    maxLength={max}
                    minLength={veld === 'naam' ? 2 : undefined}
                    required={verplicht}
                    style={fieldStyle}
                  />
                )}
              </div>
            ))}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', flexDirection: 'row' }}>
              <button
                type="submit"
                disabled={schrijfUit}
                style={{ width: 'auto', padding: '10px 16px', background: secondaryColor, color: primaryColor, border: 'none', borderRadius: '8px', fontWeight: 700, fontSize: '14px', cursor: schrijfUit ? 'not-allowed' : 'pointer', opacity: schrijfUit ? 0.7 : 1 }}
              >
                {opslaan ? 'Saving...' : bewerkId ? 'Save location' : 'Add location'}
              </button>
              <button
                type="button"
                onClick={annuleer}
                disabled={opslaan}
                style={{ width: 'auto', padding: '10px 12px', background: 'transparent', color: '#6B7280', border: 'none', fontSize: '14px', cursor: 'pointer' }}
              >
                Cancel
              </button>
            </div>
            <p style={{ color: '#6B7280', fontSize: '12px', margin: '16px 0 0' }}>Contact details are only visible to administrators of your organization.</p>
          </form>
        </section>

        <section>
          <h2 style={{ color: primaryColor, fontWeight: 800, fontSize: '15px', margin: '0 0 12px' }}>Locations of your organization</h2>
          {locaties.length === 0 && (
            <div style={{ ...kaartStyle, color: '#6B7280', fontSize: '14px' }}>No locations yet.</div>
          )}
          {locaties.map((locatie) => (
            <article key={locatie.id} style={{ ...kaartStyle, padding: '20px', marginBottom: '12px' }}>
              <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', margin: '0 0 8px', overflowWrap: 'anywhere' }}>{locatie.naam}</h3>
              <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(0, max-content) minmax(0, 1fr)', columnGap: '12px', rowGap: '6px', fontSize: '14px' }}>
                {([
                  ['Address', locatie.adres],
                  ['Phone', locatie.telefoon],
                  ['Email', locatie.email],
                  ['Contact person', locatie.contactpersoon],
                ] as [string, string | null][]).filter(([, waarde]) => waarde).map(([label, waarde]) => (
                  <div key={label} style={{ display: 'contents' }}>
                    <dt style={{ color: '#9CA3AF' }}>{label}</dt>
                    <dd style={{ margin: 0, color: '#374151', overflowWrap: 'anywhere' }}>{waarde}</dd>
                  </div>
                ))}
                {locatie.website && (
                  <div style={{ display: 'contents' }}>
                    <dt style={{ color: '#9CA3AF' }}>Website</dt>
                    <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>
                      <a href={locatie.website} target="_blank" rel="noopener noreferrer" style={{ color: '#1F5C99' }}>{locatie.website}</a>
                    </dd>
                  </div>
                )}
                {locatie.opmerking && (
                  <div style={{ display: 'contents' }}>
                    <dt style={{ color: '#9CA3AF' }}>Note</dt>
                    <dd style={{ margin: 0, color: '#374151', overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{locatie.opmerking}</dd>
                  </div>
                )}
              </dl>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', marginTop: '14px' }}>
                <button
                  type="button"
                  onClick={() => begin(locatie)}
                  disabled={isDemo}
                  style={{ background: 'none', border: 'none', padding: 0, color: '#1F5C99', fontSize: '13px', fontWeight: 700, cursor: isDemo ? 'not-allowed' : 'pointer' }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => { setVerwijderVoor(locatie.id); setFout(''); setSucces('') }}
                  disabled={isDemo || verwijderVoor === locatie.id}
                  style={{ background: 'none', border: 'none', padding: 0, color: '#DC2626', fontSize: '13px', fontWeight: 700, cursor: isDemo ? 'not-allowed' : 'pointer' }}
                >
                  Delete
                </button>
              </div>
              {verwijderVoor === locatie.id && (
                <Bevestiging
                  vraag={`Delete ${locatie.naam}?`}
                  details="The location is also removed from competitions that are not active. This cannot be undone."
                  bevestigTekst="Delete"
                  gevaarlijk
                  bezig={verwijderBezig}
                  onBevestig={() => verwijder(locatie.id)}
                  onAnnuleer={() => setVerwijderVoor(null)}
                />
              )}
            </article>
          ))}
        </section>
      </main>
    </div>
  )
}
