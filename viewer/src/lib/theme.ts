// Theme: follow the OS (system), or force light / dark (docs/policies/ui-priority.md "ダークモード").
// The value lives on <html data-theme> and in localStorage; index.html applies it before the first paint.

export type Theme = 'system' | 'light' | 'dark'
const THEME_KEY = 'task-viewer.theme.v1'
export const THEME_LABELS: Record<Theme, string> = { system: '自動（OSに合わせる）', light: 'ライト', dark: 'ダーク' }
export const THEME_ORDER: Theme[] = ['system', 'light', 'dark']

export function readTheme(): Theme {
  try {
    const value = localStorage.getItem(THEME_KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, theme)
  } catch {
    // Storage may be unavailable; the theme still applies until the page is reloaded.
  }
}
