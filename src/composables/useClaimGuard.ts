import { Notify } from 'quasar'
import type { RawIssue, Ticket } from '../domain/model'
import { useWayfinderStore } from '../stores/wayfinder'

/** Copy / open actions that live-check a takeable ticket first (see WayfinderSync.guard). */
export function useClaimGuard() {
  const store = useWayfinderStore()

  /** Run `action`, but first verify a takeable ticket is still free; ask on an unverifiable one. */
  async function guarded(
    repo: string,
    issueNumber: number,
    needsGuard: boolean,
    action: () => void,
    overrideLabel = 'Copy anyway',
  ): Promise<void> {
    if (!needsGuard) {
      action()
      return
    }
    const result = await store.guard(repo, issueNumber)
    if (result.status === 'proceed') {
      action()
    } else if (result.status === 'blocked') {
      Notify.create({ message: `⚠ ${result.warning}`, type: 'warning', timeout: 6000 })
    } else {
      Notify.create({
        message: result.message,
        type: 'warning',
        timeout: 8000,
        actions: [{ label: overrideLabel, color: 'white', handler: action }],
      })
    }
  }

  function copyText(text: string): void {
    navigator.clipboard.writeText(text).then(
      () => Notify.create({ message: `Copied: ${text}`, timeout: 3000 }),
      () => Notify.create({ message: 'Copy failed — clipboard unavailable', type: 'negative' }),
    )
  }

  function copyCommand(ticket: Ticket | null, issue: RawIssue): void {
    copyText(store.commandText(issue.html_url, ticket?.type ?? null))
  }

  function openUrl(issue: RawIssue): void {
    window.open(issue.html_url, '_blank', 'noopener,noreferrer')
  }

  /** Copy the command for the newest takeable ticket, after the claim guard. */
  function copyNextTakeable(): void {
    const pick = store.pickNextTakeable()
    if (pick.status === 'no-data') {
      Notify.create({ message: 'Wayfinder: no data yet — sync first.', timeout: 4000 })
      return
    }
    if (pick.status === 'none') {
      Notify.create({ message: 'Wayfinder: no takeable tickets right now.', timeout: 4000 })
      return
    }
    const { ticket } = pick
    void guarded(pick.repo, ticket.issue.number, true, () => {
      copyCommand(ticket, ticket.issue)
      Notify.create({
        message: `Next takeable: #${ticket.issue.number} ${ticket.issue.title}`,
        timeout: 4000,
      })
    })
  }

  return {
    copyNextTakeable,
    guarded,
    copyText,
    copyCommand,
    openUrl,
    guardedCopy: (ticket: Ticket | null, issue: RawIssue) =>
      guarded(
        ticket?.repo ?? '',
        issue.number,
        !!ticket?.frontier,
        () => copyCommand(ticket, issue),
        'Copy anyway',
      ),
    guardedOpen: (ticket: Ticket | null, issue: RawIssue) =>
      guarded(
        ticket?.repo ?? '',
        issue.number,
        !!ticket?.frontier,
        () => openUrl(issue),
        'Open anyway',
      ),
  }
}
