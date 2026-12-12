import { renderTicketCard, type TicketCardOptions } from './cards'
import { issueKey, type MapTree } from '../domain/model'
import { groupTicketsByActionability } from '../domain/view-state'

/** Which collapsible headers are folded; owned by the view so it survives re-renders. */
export interface CollapseState {
  has(key: string): boolean
  toggle(key: string): void
}

/** Make `heading` fold/unfold its `container` (a wrapper that holds the heading and its content). */
export function makeCollapsible(
  container: HTMLElement,
  heading: HTMLElement,
  key: string,
  state: CollapseState,
): void {
  const apply = (): void => {
    const folded = state.has(key)
    container.classList.toggle('is-collapsed', folded)
    heading.setAttr('aria-expanded', String(!folded))
  }
  heading.classList.add('wf-collapsible')
  heading.tabIndex = 0
  heading.setAttr('role', 'button')
  const toggle = (): void => {
    state.toggle(key)
    apply()
  }
  heading.addEventListener('click', toggle)
  heading.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      toggle()
    }
  })
  apply()
}

/** Compact mode: full-width rows grouped by actionability. */
export function renderList(
  section: HTMLElement,
  map: MapTree,
  cardOptions: Omit<TicketCardOptions, 'asRow'>,
  collapse: CollapseState,
): void {
  const groups = groupTicketsByActionability(map.tickets)
  const list = section.createDiv({ cls: 'wf-list' })
  for (const group of groups) {
    if (group.tickets.length === 0) continue
    const box = list.createDiv({ cls: 'wf-group' })
    const heading = box.createDiv({ cls: 'wf-group-h' })
    heading.createSpan({ text: group.label })
    heading.createSpan({ cls: 'wf-group-count', text: String(group.tickets.length) })
    makeCollapsible(
      box,
      heading,
      `group:${issueKey(map.repo, map.issue.number)}:${group.label}`,
      collapse,
    )
    for (const ticket of group.tickets) {
      const card = renderTicketCard(box, ticket, map, { ...cardOptions, asRow: true })
      // Scroll anchor for re-renders; includes the group so a card that moved
      // (takeable → claimed) isn't used as the anchor.
      card.dataset.anchor = `${group.label}:${issueKey(ticket.repo, ticket.issue.number)}`
    }
  }
}
