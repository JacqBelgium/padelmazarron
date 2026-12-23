// Level badge for the admin pages only (invitation list, participants, substitute candidates). Never use it on a
// public page, in a PDF or in an e-mail. The number comes from the server only when the player shares it.
import React from 'react'
import { niveauTekst } from '@/lib/niveaus'

// The client-side shape of one entry of GET /api/wedstrijden/[id]/niveaus.
export type NiveauStatus = { bekend: boolean; niveau?: number; label?: string }

// Reads one entry of the response; anything unexpected counts as unknown, extra fields are dropped.
export function leesNiveauStatus(waarde: unknown): NiveauStatus {
  const w = (waarde ?? {}) as { bekend?: unknown; niveau?: unknown; label?: unknown }
  if (typeof w.niveau === 'number' && typeof w.label === 'string' && w.label) return { bekend: true, niveau: w.niveau, label: w.label }
  return { bekend: w.bekend === true }
}

export function niveauBadgeTekst(status: NiveauStatus): string {
  if (status.niveau !== undefined && status.label) return niveauTekst(status.niveau, status.label)
  return status.bekend ? 'Level known (not shared)' : 'Level unknown'
}

// Sorting "by level": visible levels first, from the strongest (1) to the weakest (9); the rest at the end.
export function niveauSorteerwaarde(status: NiveauStatus | undefined): number {
  return status?.niveau !== undefined && status.label ? status.niveau : 99
}

export default function NiveauBadge({ status }: { status: NiveauStatus | undefined }) {
  if (!status) return null // Not loaded (or loading failed): no label at all.
  const zichtbaar = status.niveau !== undefined && !!status.label
  const kleur = zichtbaar ? { background: '#DBEAFE', color: '#1E3A8A' } : status.bekend ? { background: '#DCFCE7', color: '#166534' } : { background: '#FEF9C3', color: '#854D0E' }
  return (
    <span className="niveau-badge" style={{ ...kleur, padding: '1px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: 600, maxWidth: '100%', overflowWrap: 'anywhere' }}>
      {niveauBadgeTekst(status)}
    </span>
  )
}
