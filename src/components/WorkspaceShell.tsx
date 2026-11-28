import { THEME_HINT_KEY } from '../lib/storageFormat'
import { useEffect, useLayoutEffect, type ReactNode } from 'react'
import { BookUser, LayoutDashboard, ReceiptText, Settings as SettingsIcon } from 'lucide-react'
import type { PageKey, Settings, ThemeMode } from '../types'
import { APP_VERSION } from '../version'
import { ThemeSwitch } from './ThemeSwitch'
import { applyResolvedTheme, resolveTheme } from '../lib/theme'

const navItems: Array<{ key: PageKey; label: string; icon: typeof ReceiptText }> = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'invoices', label: 'Rechnungen', icon: ReceiptText },
  { key: 'people', label: 'Personen', icon: BookUser },
  { key: 'settings', label: 'Einstellungen', icon: SettingsIcon },
]

const backupDateFormatter = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

interface WorkspaceShellProps {
  children: ReactNode
  page: PageKey
  settings: Settings
  theme: ThemeMode
  mode: 'real' | 'demo'
  draftCount: number
  lastBackupAt: string | null
  saveStateLabel: 'saved' | 'saving' | 'error'
  saveStatus: string
  onNavigate: (next: PageKey, afterNavigation?: () => void) => void
  onThemeChange: (theme: ThemeMode) => void
}

export function WorkspaceShell({
  children,
  page,
  settings,
  theme,
  mode,
  draftCount,
  lastBackupAt,
  saveStateLabel,
  saveStatus,
  onNavigate,
  onThemeChange,
}: WorkspaceShellProps) {
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', settings.reducedMotion)
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => applyResolvedTheme(resolveTheme(theme))
    apply()
    if (theme !== 'system') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings.reducedMotion, theme])

  useEffect(() => {
    if (mode !== 'real') return
    try {
      localStorage.setItem(THEME_HINT_KEY, settings.theme)
    } catch {
      /* The hint is optional; the confirmed settings remain authoritative. */
    }
  }, [mode, settings.theme])

  const backupStatusLabel = lastBackupAt
    ? `Letzter JSON-Export: ${backupDateFormatter.format(new Date(lastBackupAt))}`
    : 'Noch kein Backup'
  return (
    <>
      <a href="#main-content" className="skip-link">
        Zum Inhalt springen
      </a>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            <ReceiptText />
          </span>
          <div>
            <strong>RiffRechnung</strong>
          </div>
        </div>
        <nav aria-label="Hauptnavigation">
          {navItems.map(({ key, label, icon: Icon }) => (
            <button
              className={page === key ? 'is-active' : ''}
              aria-current={page === key ? 'page' : undefined}
              aria-label={label}
              aria-describedby={key === 'invoices' && draftCount > 0 ? 'nav-draft-count' : undefined}
              key={key}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true })
                onNavigate(key)
              }}
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
              {key === 'invoices' && draftCount > 0 && (
                <b
                  id="nav-draft-count"
                  aria-label={`${draftCount} ${draftCount === 1 ? 'Entwurf' : 'Entwürfe'}`}
                  title={`${draftCount} ${draftCount === 1 ? 'Entwurf' : 'Entwürfe'}`}
                >
                  {draftCount}
                </b>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar__privacy">
          <span>
            <ShieldDot />
          </span>
          <div>
            <strong>Nur auf diesem Gerät</strong>
            <small>Keine automatische Cloud-Übertragung</small>
          </div>
        </div>
        <a
          className="sidebar__version"
          href="https://github.com/sl3ndrr/RiffRechnung/blob/main/docs/about.md"
          target="_blank"
          rel="noreferrer"
          aria-label={`Info öffnen (neuer Tab), aktuelle Version ${APP_VERSION}`}
        >
          Info · Version {APP_VERSION}
        </a>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <div className="topbar__end">
            <div className="topbar__storage-status" role="status" aria-live="polite">
              <span
                className={`save-indicator ${saveStateLabel === 'saving' ? 'is-saving' : saveStateLabel === 'error' ? 'is-error' : ''}`}
              >
                <i />
                {saveStatus}
              </span>
              <span className="backup-indicator">{backupStatusLabel}</span>
            </div>
            <ThemeSwitch theme={theme} onChange={onThemeChange} />
          </div>
        </header>

        {children}
      </div>
    </>
  )
}

function ShieldDot() {
  return (
    <span className="shield-dot" aria-hidden="true">
      <i />
    </span>
  )
}
