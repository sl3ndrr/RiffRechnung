import type { ThemeMode } from '../types'

export type ResolvedTheme = 'light' | 'dark'

export function resolveTheme(theme: ThemeMode): ResolvedTheme {
  return theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    ? 'dark'
    : 'light'
}

export function applyResolvedTheme(theme: ResolvedTheme) {
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(root).getPropertyValue('--surface').trim())
}
