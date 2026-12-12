import { blockerLabel, descriptionOf, type MapTree, type Ticket } from '../domain/model'

function child(parent: HTMLElement, cls: string, text?: string, tag = 'div'): HTMLElement {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text !== undefined) el.textContent = text
  parent.appendChild(el)
  return el
}

export class HoverCards {
  private card: HTMLElement | null = null
  /** The element the open card belongs to. */
  private owner: Element | null = null

  clear(): void {
    this.card?.remove()
    this.card = null
    this.owner = null
  }

  /** Close the card if a re-render removed the element it belongs to. */
  clearIfDetached(): void {
    if (this.owner && !this.owner.isConnected) this.clear()
  }

  /** `cta` overrides the footer hint (the graph has no inline card buttons). */
  attach(el: Element, ticket: Ticket | null, map: MapTree | null, cta?: string): void {
    this.attachLive(el, () => ({ ticket, map }), cta)
  }

  /**
   * Like attach, but reads the ticket/map when the card opens — for elements that
   * outlive a re-render (graph nodes) and must not show the data they were built with.
   */
  attachLive(
    el: Element,
    source: () => { ticket: Ticket | null; map: MapTree | null },
    cta?: string,
  ): void {
    el.addEventListener('mouseenter', () => {
      this.clear()
      const { ticket, map } = source()
      const card = child(document.body, 'wf-hovercard')
      this.card = card
      this.owner = el

      const issue = ticket ? ticket.issue : map?.issue
      if (!issue) return
      const row = child(card, 'wf-row1')
      child(row, 'wf-num', `#${issue.number}`, 'span')
      if (ticket) {
        child(row, `wf-type wf-hc-${ticket.type}`, ticket.type, 'span')
        child(row, `wf-mode wf-mode-${ticket.mode.toLowerCase()}`, ticket.mode, 'span')
      } else {
        child(row, 'wf-type wf-hc-map', 'map', 'span')
      }
      child(card, 'wf-hc-title', issue.title)

      const description = descriptionOf(issue.body)
      if (description) {
        child(
          card,
          'wf-hc-desc',
          description.length > 420 ? `${description.slice(0, 420)}…` : description,
        )
      }

      if (ticket && ticket.blockers.length > 0) {
        const kv = child(card, 'wf-hc-kv')
        child(kv, '', 'Blocked by: ', 'span')
        const openSet = new Set(ticket.openBlockers)
        child(
          kv,
          '',
          ticket.blockers
            .map((blocker) =>
              openSet.has(blocker) ? blockerLabel(blocker) : `${blockerLabel(blocker)} ✓`,
            )
            .join('  '),
          'span',
        )
      }
      const details = child(card, 'wf-hc-kv')
      child(
        details,
        '',
        `Assignee: ${issue.assignees.join(', ') || '—'} · Updated ${relativeTime(
          Date.parse(issue.updated_at),
        )}`,
        'span',
      )
      child(
        card,
        'wf-hc-cta',
        cta ??
          (ticket
            ? 'Click for details + comments · ⧉ copies /wayfinder · ↗ opens GitHub'
            : 'Click to expand/collapse · ⓘ details + comments · ⧉ copies /wayfinder'),
      )

      const rect = el.getBoundingClientRect()
      card.style.setProperty('left', `${Math.min(rect.left, window.innerWidth - 360)}px`)
      card.style.setProperty(
        'top',
        rect.bottom + 12 + card.offsetHeight < window.innerHeight
          ? `${rect.bottom + 8}px`
          : `${Math.max(8, rect.top - card.offsetHeight - 8)}px`,
      )
    })
    el.addEventListener('mouseleave', () => this.clear())
  }
}

export function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}
