// Invitation status per email address for one competition, as shown in the player list.
// open = sent and still valid; the other values follow uitnodigingen.status (an open one past its date is verlopen).
export type UitnodigingStatus = 'open' | 'wachtlijst' | 'geweigerd' | 'verlopen' | 'geaccepteerd'

// When one email address has several invitations, the most relevant status wins.
export const STATUS_VOLGORDE: UitnodigingStatus[] = ['geaccepteerd', 'open', 'wachtlijst', 'geweigerd', 'verlopen']

export function uitnodigingStatusLabel(status: UitnodigingStatus | null | undefined) {
  if (status === 'open') return 'Invited'
  if (status === 'wachtlijst') return 'On waiting list'
  if (status === 'geweigerd') return 'Declined'
  if (status === 'verlopen') return 'Expired'
  if (status === 'geaccepteerd') return 'Accepted'
  return ''
}

// Most players can be invited at once from the list (same limit as the home app's form).
export const MAX_UITNODIGINGEN_PER_KEER = 10
