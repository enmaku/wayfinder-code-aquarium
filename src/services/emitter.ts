/** A tiny typed event emitter (no DOM or framework dependency). */
type AnyHandler = (...args: unknown[]) => void

export class Emitter<Events extends Record<string, unknown[]>> {
  private handlers = new Map<keyof Events, Set<AnyHandler>>()

  /** Subscribe; returns an unsubscribe function. */
  on<K extends keyof Events>(event: K, handler: (...args: Events[K]) => void): () => void {
    let set = this.handlers.get(event)
    if (!set) {
      set = new Set()
      this.handlers.set(event, set)
    }
    set.add(handler as unknown as AnyHandler)
    return () => this.off(event, handler)
  }

  off<K extends keyof Events>(event: K, handler: (...args: Events[K]) => void): void {
    this.handlers.get(event)?.delete(handler as unknown as AnyHandler)
  }

  emit<K extends keyof Events>(event: K, ...args: Events[K]): void {
    for (const handler of [...(this.handlers.get(event) ?? [])]) handler(...args)
  }
}
