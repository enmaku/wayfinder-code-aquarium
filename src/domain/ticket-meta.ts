import { blockerLabel, type MapTree, type Ticket } from './model'

const DAY_MS = 24 * 60 * 60 * 1000

/** How long a claimed ticket has sat untouched ("5h", "3d"), or null until it passes 24 hours. */
export function claimedIdleAge(updatedAt: string, now = Date.now()): string | null {
  const elapsed = now - Date.parse(updatedAt)
  if (!Number.isFinite(elapsed) || elapsed <= DAY_MS) return null
  const hours = Math.round(elapsed / (60 * 60 * 1000))
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`
}

/** The status line shown under a ticket card's title. */
export function ticketMetaText(ticket: Ticket, map: MapTree, now = Date.now()): string {
  const closed = ticket.issue.state === 'closed'
  const blocked = !closed && ticket.openBlockers.length > 0
  let text: string
  if (ticket.type === 'spec') {
    const impl = map.tickets.filter((t) => t.type === 'impl' && t.parent === ticket.issue.number)
    const done = impl.filter((t) => t.issue.state === 'closed').length
    const progress = impl.length > 0 ? `${done}/${impl.length} tickets done` : 'no tickets yet'
    text = closed ? `✓ implemented · ${progress}` : `● spec · ${progress}`
  } else if (closed) {
    text = '✓ resolved'
  } else if (ticket.unverified) {
    text = '⚠ blockers unverified'
  } else if (blocked) {
    text = `🔒 blocked by ${ticket.openBlockers.map(blockerLabel).join(' ')}`
  } else if (ticket.issue.assignees.length > 0) {
    const idle = claimedIdleAge(ticket.issue.updated_at, now)
    text = `● claimed by ${ticket.issue.assignees.join(', ')}${idle ? ` · idle ${idle}` : ''}`
  } else {
    text = '● open · takeable now'
  }
  if (!closed && ticket.downstreamImpact > 0) text += ` · unblocks ${ticket.downstreamImpact}`
  return text
}
