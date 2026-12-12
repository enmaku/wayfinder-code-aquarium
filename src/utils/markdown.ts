import DOMPurify from 'dompurify'
import { marked } from 'marked'

let hooked = false

/** Every link opens in a new tab and never navigates the app away. */
function ensureHooks(): void {
  if (hooked) return
  hooked = true
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    }
  })
}

/** Render untrusted GitHub-flavoured markdown to sanitized HTML. */
export function renderMarkdown(source: string): string {
  ensureHooks()
  const html = marked.parse(source, { gfm: true, async: false }) as string
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } })
}
