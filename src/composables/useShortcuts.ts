import { onBeforeUnmount, onMounted } from 'vue'
import { matchShortcut, type ShortcutAction } from '../domain/shortcuts'
import { useViewStore } from '../stores/view'
import { useWayfinderStore } from '../stores/wayfinder'
import { useClaimGuard } from './useClaimGuard'

/** Global keyboard shortcuts (see domain/shortcuts.ts for the key map and guards). */
export function useShortcuts(): void {
  const store = useWayfinderStore()
  const view = useViewStore()
  const claim = useClaimGuard()

  const run: Record<ShortcutAction, () => void> = {
    sync: () => void (!store.demo && store.sync(false)),
    fullSync: () => void (!store.demo && store.sync(true)),
    copyNext: () => claim.copyNextTakeable(),
    fit: () => view.canvas?.fit(),
    zoomIn: () => view.canvas?.zoomBy(1.15),
    zoomOut: () => view.canvas?.zoomBy(1 / 1.15),
    cycleMode: () => view.cycleMode(),
    settings: () => (view.settingsOpen = true),
    help: () => (view.shortcutsOpen = true),
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.repeat) return
    const dialogOpen = document.querySelector('.q-dialog') !== null
    const action = matchShortcut(event, dialogOpen)
    if (!action) return
    event.preventDefault()
    run[action]()
  }

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
}
