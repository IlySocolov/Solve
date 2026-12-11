const workspaceThemeKey = 'kuzovtech-service-theme'

export function readWorkspaceTheme() {
  try { return localStorage.getItem(workspaceThemeKey) === 'light' ? 'light' : 'dark' }
  catch { return 'dark' }
}

export function saveWorkspaceTheme(theme) {
  try { localStorage.setItem(workspaceThemeKey, theme) } catch { /* The theme still applies until the tab closes. */ }
}

export function workspaceThemeColor(theme) {
  return theme === 'light' ? '#f2f4f7' : '#1c1c1b'
}
