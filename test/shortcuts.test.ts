import { describe, expect, it } from 'vitest'
import { isTypingTarget, matchShortcut, SHORTCUTS } from '../src/domain/shortcuts'

const ev = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
})

describe('matchShortcut', () => {
  it('maps keys to actions', () => {
    expect(matchShortcut(ev('r'), false)).toBe('sync')
    expect(matchShortcut(ev('R', { shiftKey: true }), false)).toBe('fullSync')
    expect(matchShortcut(ev('n'), false)).toBe('copyNext')
    expect(matchShortcut(ev('+', { shiftKey: true }), false)).toBe('zoomIn')
    expect(matchShortcut(ev('='), false)).toBe('zoomIn')
    expect(matchShortcut(ev('-'), false)).toBe('zoomOut')
    expect(matchShortcut(ev('m'), false)).toBe('cycleMode')
    expect(matchShortcut(ev(','), false)).toBe('settings')
    expect(matchShortcut(ev('?', { shiftKey: true }), false)).toBe('help')
    expect(matchShortcut(ev('x'), false)).toBeNull()
  })
  it('ignores modifiers, dialogs and typing targets', () => {
    expect(matchShortcut(ev('r', { ctrlKey: true }), false)).toBeNull()
    expect(matchShortcut(ev('r', { metaKey: true }), false)).toBeNull()
    expect(matchShortcut(ev('r', { altKey: true }), false)).toBeNull()
    expect(matchShortcut(ev('r'), true)).toBeNull()
    expect(matchShortcut(ev('r', { target: { tagName: 'INPUT' } }), false)).toBeNull()
    expect(
      matchShortcut(ev('r', { target: { tagName: 'DIV', isContentEditable: true } }), false),
    ).toBeNull()
    expect(matchShortcut(ev('r', { target: { tagName: 'BUTTON' } }), false)).toBe('sync')
  })
  it('has unique keys', () => {
    const keys = SHORTCUTS.flatMap((s) => s.keys)
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('detects typing targets', () => {
    expect(isTypingTarget({ tagName: 'textarea' })).toBe(true)
    expect(isTypingTarget({ tagName: 'SELECT' })).toBe(true)
    expect(isTypingTarget(null)).toBe(false)
  })
})
