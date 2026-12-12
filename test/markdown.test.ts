// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/utils/markdown'

describe('renderMarkdown', () => {
  it('renders GFM (tables, task lists, strikethrough)', () => {
    const html = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~\n\n- [x] done')
    expect(html).toContain('<table>')
    expect(html).toContain('<del>gone</del>')
    expect(html).toContain('type="checkbox"')
  })

  it('strips script tags and inline handlers', () => {
    const html = renderMarkdown('hi <script>alert(1)</script> <img src=x onerror="alert(2)">')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
  })

  it('strips javascript: URLs', () => {
    const html = renderMarkdown('[x](javascript:alert(1))')
    expect(html).not.toContain('javascript:')
  })

  it('gives every link target=_blank and rel=noopener noreferrer', () => {
    const html = renderMarkdown(
      '[a](https://example.com) <a href="https://b.example" target="_self">b</a>',
    )
    const links = html.match(/<a [^>]*>/g) ?? []
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link).toContain('target="_blank"')
      expect(link).toContain('rel="noopener noreferrer"')
    }
  })
})
