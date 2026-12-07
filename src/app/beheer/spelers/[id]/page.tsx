'use client'

import React, { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter, useParams } from 'next/navigation'
import { useDemo } from '@/lib/useDemo'
import type { Geslacht, Speler } from '@/types/database'
import { geslachtLabel } from '@/lib/labels'
import TenantNav from '@/components/TenantNav'
import { useTenantContext } from '@/lib/TenantContext'
import Bevestiging from '@/components/Bevestiging'

// Gender is required: Man, Woman or Other.
const GESLACHTEN: Geslacht[] = ['M', 'V', 'X']

export default function BewerkSpelerPage() {
  const [speler, setSpeler] = useState<Speler | null>(null)
  const [voornaam, setVoornaam] = useState('')
  const [achternaam, setAchternaam] = useState('')
  const [geslacht, setGeslacht] = useState<Geslacht>('M')
  const [email, setEmail] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [status, setStatus] = useState('Actief')
  const [fout, setFout] = useState('')
  const [laden, setLaden] = useState(true)
  const [opslaan, setOpslaan] = useState(false)
  const [blokkeerVraag, setBlokkeerVraag] = useState(false)
  const [blokkeren, setBlokkeren] = useState(false)
  const [bericht, setBericht] = useState('')
  const router = useRouter()
  const params = useParams()
  const supabase = createClient()
  const { primaryColor, secondaryColor, naam: organisatieNaam } = useTenantContext()
  const { isDemo } = useDemo()

  useEffect(() => { laadSpeler() }, [])

  async function laadSpeler() {
    const { data } = await supabase.from('spelers').select('*').eq('id', params.id).single()
    if (data) {
      setSpeler(data)
      setVoornaam(data.voornaam)
      setAchternaam(data.achternaam)
      setGeslacht(data.geslacht)
      setEmail(data.email)
      setWhatsapp(data.whatsapp ?? '')
      setStatus(data.status)
    }
    setLaden(false)
  }

  async function handleOpslaan(e: React.FormEvent) {
    e.preventDefault()
    if (isDemo) return
    setOpslaan(true)
    // Blocking and unblocking go only through the buttons (server routes): a blocked player keeps its status here.
    const { error } = await supabase
      .from('spelers')
      .update({ voornaam, achternaam, geslacht, email, whatsapp: whatsapp || null, ...(geblokkeerd ? {} : { status }) })
      .eq('id', params.id)
    if (error) { setFout(`Error: ${error.message}`); setOpslaan(false) }
    else router.push('/beheer/spelers')
  }

  // Unblock: status back to Active, no participant check.
  async function handleDeblokkeren() {
    if (isDemo) return
    setBlokkeren(true); setFout(''); setBericht('')
    try {
      const response = await fetch(`/api/spelers/${params.id}/deblokkeer`, { method: 'POST', cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.ok) { setFout(data.fout || 'Could not unblock this player.'); return }
      await laadSpeler()
      setBericht('✓ Player unblocked. The status is Active again.')
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setBlokkeren(false)
    }
  }

  // Block instead of delete: the server refuses while the player is a participant in a competition that
  // is not finished, and the page shows that message. Only a successful block returns to the list.
  async function handleBlokkeren() {
    if (isDemo) return
    setBlokkeren(true); setFout('')
    try {
      const response = await fetch(`/api/spelers/${params.id}/blokkeer`, { method: 'POST', cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.ok) {
        setFout(data.fout || 'Could not block this player.')
        setBlokkeerVraag(false)
        return
      }
      router.push('/beheer/spelers')
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setBlokkeren(false)
    }
  }

  const geblokkeerd = speler?.status === 'Geblokkeerd'

  const inputStyle = {
    width: '100%', padding: '12px 16px',
    border: '1px solid #E5E7EB', borderRadius: '8px',
    fontSize: '15px', outline: 'none', boxSizing: 'border-box' as const,
    background: isDemo ? '#F9FAFB' : '#ffffff', color: primaryColor,
  }
  const labelStyle = { display: 'block', color: '#374151', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }

  if (laden) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
      <div style={{ color: secondaryColor }}>Loading...</div>
    </div>
  )

  if (!speler) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif' }}>
      Player not found.
    </div>
  )

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      <TenantNav back={{ href: '/beheer/spelers', label: 'Players' }} />


      <div style={{ background: primaryColor, padding: '32px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div style={{ maxWidth: '600px', margin: '0 auto' }}>
          <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}>{organisatieNaam}</p>
          <h1 style={{ color: '#ffffff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: 0 }}>
            {isDemo ? 'View player' : 'Edit player'}
          </h1>
        </div>
      </div>

      <div style={{ maxWidth: '600px', margin: '0 auto', padding: '40px 32px' }}>
        <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '32px' }}>
          <form onSubmit={handleOpslaan}>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' }}>
              <div>
                <label style={labelStyle}>First name</label>
                <input type="text" value={voornaam} onChange={e => setVoornaam(e.target.value)} style={inputStyle} required readOnly={isDemo} />
              </div>
              <div>
                <label style={labelStyle}>Last name</label>
                <input type="text" value={achternaam} onChange={e => setAchternaam(e.target.value)} style={inputStyle} required readOnly={isDemo} />
              </div>
            </div>

            <div style={{ marginBottom: '20px' }}>
              <label style={labelStyle}>Gender</label>
              <div style={{ display: 'flex', gap: '16px' }}>
                {GESLACHTEN.map(val => ({ val, label: geslachtLabel(val) })).map(opt => (
                  <label key={opt.val} style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: isDemo ? 'not-allowed' : 'pointer', fontSize: '14px', color: '#374151' }}>
                    <input type="radio" value={opt.val} checked={geslacht === opt.val} onChange={() => !isDemo && setGeslacht(opt.val)} disabled={isDemo} />
                    {opt.label}
                  </label>
                ))}
              </div>
            </div>

            <div style={{ marginBottom: '20px' }}>
              <label style={labelStyle}>Email address</label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} style={inputStyle} required readOnly={isDemo} />
            </div>

            <div style={{ marginBottom: '20px' }}>
              <label style={labelStyle}>WhatsApp <span style={{ color: '#9CA3AF', fontWeight: 400 }}>(optional)</span></label>
              <input type="text" value={whatsapp} onChange={e => setWhatsapp(e.target.value)} placeholder="+32 ..." style={inputStyle} readOnly={isDemo} />
            </div>

            <div style={{ marginBottom: '28px' }}>
              <label style={labelStyle}>Status</label>
              {geblokkeerd ? (
                // Blocked: shown read-only; use 'Unblock player' to change it.
                <select value="Geblokkeerd" style={{ ...inputStyle, background: '#F9FAFB' }} disabled>
                  <option value="Geblokkeerd">Blocked</option>
                </select>
              ) : (
                <select value={status} onChange={e => setStatus(e.target.value)} style={inputStyle} disabled={isDemo}>
                  <option value="Actief">Active</option>
                  <option value="Afgemeld">Unsubscribed</option>
                  {/* A stored value other than these (e.g. Verwijderd) stays visible. */}
                  {status !== 'Actief' && status !== 'Afgemeld' && <option value={status}>{status}</option>}
                </select>
              )}
            </div>

            {bericht && (
              <div role="status" style={{ background: '#DCFCE7', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '12px 16px', marginBottom: '20px', color: '#166534', fontSize: '14px', fontWeight: 600 }}>
                {bericht}
              </div>
            )}
            {fout && (
              <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '12px 16px', marginBottom: '20px', color: '#DC2626', fontSize: '14px' }}>
                {fout}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: '12px' }}>
                {!isDemo && (
                  <button type="submit" disabled={opslaan} style={{ background: secondaryColor, color: primaryColor, padding: '12px 28px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '15px', cursor: 'pointer' }}>
                    {opslaan ? 'Saving...' : 'Save changes'}
                  </button>
                )}
                <a href="/beheer/spelers" style={{ padding: '12px 20px', borderRadius: '8px', textDecoration: 'none', fontSize: '15px', color: '#6B7280', background: '#F3F4F6' }}>
                  Back
                </a>
              </div>
              {!isDemo && geblokkeerd && (
                <button type="button" onClick={handleDeblokkeren} disabled={blokkeren} style={{ background: 'transparent', border: 'none', color: '#1F5C99', fontSize: '14px', cursor: 'pointer', fontWeight: 600 }}>
                  {blokkeren ? 'Unblocking...' : 'Unblock player'}
                </button>
              )}
              {!isDemo && !geblokkeerd && (
                <button type="button" onClick={() => { setBlokkeerVraag(true); setFout(''); setBericht('') }} disabled={blokkeerVraag} style={{ background: 'transparent', border: 'none', color: '#DC2626', fontSize: '14px', cursor: 'pointer', fontWeight: 600 }}>
                  Block player
                </button>
              )}
            </div>
            {!isDemo && !geblokkeerd && blokkeerVraag && (
              <Bevestiging
                vraag={`Block ${voornaam} ${achternaam}?`}
                details="The player is no longer offered when you choose participants, and keeps appearing in existing results and standings. You can unblock the player later."
                bezig={blokkeren}
                gevaarlijk
                bevestigTekst="Block player"
                onBevestig={handleBlokkeren}
                onAnnuleer={() => setBlokkeerVraag(false)}
              />
            )}

          </form>
        </div>
      </div>

    </div>
  )
}
