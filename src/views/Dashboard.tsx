import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { ArrowUpRight, CheckCheck, Download, FilePlus2, LayoutDashboard, Plus } from 'lucide-react'
import type { AppState, PageKey } from '../types'
import { EmptyState } from '../components/EmptyState'
import { DashboardNumber } from '../components/DashboardNumber'
import { StatusChip } from '../components/StatusChip'
import { DashboardMonthlyChart } from '../components/DashboardMonthlyChart'
import { dashboardStats } from '../lib/dashboardStats'
import { dashboardBackupDue, dashboardGreeting, dashboardMonthLabel, dashboardNextDue, dashboardDeadlineProgress, dashboardNumberText } from '../lib/dashboardPresentation'
import { localToday } from '../lib/calendar'
import { euro, formatDate } from '../lib/utils'

const systemClock = () => new Date()
const todayFormatter = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const days = (count: number, dative = false) => `${count} ${count === 1 ? 'Tag' : dative ? 'Tagen' : 'Tage'}`

interface DashboardProps {
  state: AppState
  mode: 'real' | 'demo'
  lastBackupAt: string | null
  clock?: () => Date
  onNavigate: (page: PageKey) => void
  onNew: () => void
  onNewPerson: () => void
  onOpenInvoice: (id: string) => void
  onShowClaims: (filter: 'unpaid' | 'overdue') => void
  onExport: () => void
  onLoadDemo?: () => void
}

export function Dashboard({ state, mode, lastBackupAt, clock = systemClock, onNavigate, onNew, onNewPerson, onOpenInvoice, onShowClaims, onExport, onLoadDemo }: DashboardProps) {
  const [now, setNow] = useState(clock)
  const [year, setYear] = useState<number>()
  useEffect(() => {
    const timer = window.setInterval(() => setNow(clock()), 60_000)
    return () => window.clearInterval(timer)
  }, [clock])
  const stats = useMemo(() => dashboardStats(state, now, year), [state, now, year])
  const showBackup = mode === 'real' && state.invoices.length > 0 && dashboardBackupDue(lastBackupAt, now)
  const nextDue = dashboardNextDue(stats.open.items)
  const empty = !state.invoices.length && !stats.people.guardians && !stats.people.students
  const openValue = dashboardNumberText(stats.open.totalCents, true)
  const overdueValue = dashboardNumberText(stats.open.overdueCents, true)
  const paidValue = dashboardNumberText(stats.paid.currentMonth.cents, true)
  const activeValue = dashboardNumberText(stats.people.activeStudents)
  const metricChars = Math.max(openValue.length, overdueValue.length, paidValue.length, activeValue.length)

  return <div className="page dashboard-page">
    <header className="page-header dashboard-header">
      <div><p className="eyebrow">Dashboard</p><h1 tabIndex={-1}>{dashboardGreeting(state.settings.issuer.name, now)}</h1><p><time dateTime={localToday(now)}>{todayFormatter.format(now)}</time></p>
        {!state.settings.issuer.name.trim() && <p className="dashboard-name-hint">Deinen Namen kannst du in den <button className="button button--text" aria-label="Namen in den Einstellungen hinterlegen" onClick={() => onNavigate('settings')}>Einstellungen</button> hinterlegen.</p>}
      </div>
      {stats.people.students > 0 && <button className="button button--primary button--large" onClick={onNew}><FilePlus2 aria-hidden="true" /> Neue Rechnung</button>}
    </header>

    {empty && <section className="surface dashboard-empty" aria-label="Einrichtung"><EmptyState icon={LayoutDashboard} title="Willkommen bei RiffRechnung" description="Lege deine erste Person an und hinterlege Absender und Konto in den Einstellungen. Dann kann die erste Rechnung starten." action={<><p>1 Einstellungen ausfüllen · 2 Person anlegen · 3 Erste Rechnung erstellen</p><div className="button-row"><button className="button button--primary" onClick={onNewPerson}><Plus aria-hidden="true" /> Person anlegen</button><button className="button button--tonal" onClick={onNew}><FilePlus2 aria-hidden="true" /> Neue Rechnung</button></div></>} /></section>}
    {onLoadDemo && <button className="button button--text dashboard-demo" onClick={onLoadDemo}>Mit Beispieldaten testen</button>}

    <div className="dashboard-grid" style={{ '--metric-chars': metricChars } as CSSProperties}>
      <article className="surface dashboard-stat dashboard-stat--open" aria-labelledby="dashboard-open">
        <div className="dashboard-stat__content" style={{ '--stagger-index': 0 } as CSSProperties}>
        <h2 id="dashboard-open">Offen</h2>
        <button type="button" className="dashboard-stat__link" onClick={() => onShowClaims('unpaid')}>
          <span className="sr-only">Offene Rechnungen anzeigen · </span>
          <DashboardNumber value={stats.open.totalCents} display={openValue} />
          <ArrowUpRight aria-hidden="true" />
        </button>
        <p>{stats.open.count} {stats.open.count === 1 ? 'offene Rechnung' : 'offene Rechnungen'}</p>
        {nextDue && <p className="dashboard-stat__next">Nächste Fälligkeit · <time dateTime={nextDue.dueDate}>{formatDate(nextDue.dueDate)}</time> · {nextDue.daysUntilDue === 0 ? 'heute' : `in ${days(nextDue.daysUntilDue, true)}`}</p>}
        </div>
      </article>
      <article className="surface dashboard-stat dashboard-stat--overdue" aria-labelledby="dashboard-overdue">
        <div className="dashboard-stat__content" style={{ '--stagger-index': 1 } as CSSProperties}>
        <h2 id="dashboard-overdue">Überfällig</h2>
        <button type="button" className="dashboard-stat__link" onClick={() => onShowClaims('overdue')}>
          <span className="sr-only">Überfällige Rechnungen anzeigen · </span>
          <DashboardNumber value={stats.open.overdueCents} display={overdueValue} />
          <ArrowUpRight aria-hidden="true" />
        </button>
        <p>{stats.open.overdueCount} {stats.open.overdueCount === 1 ? 'überfällige Rechnung' : 'überfällige Rechnungen'}</p>
        </div>
      </article>
      <article className="surface dashboard-stat dashboard-stat--paid" aria-labelledby="dashboard-paid">
        <div className="dashboard-stat__content" style={{ '--stagger-index': 2 } as CSSProperties}>
        <h2 id="dashboard-paid">Zahlungseingang <span>{dashboardMonthLabel(now)}</span></h2>
        <DashboardNumber value={stats.paid.currentMonth.cents} display={paidValue} />
        <p>{stats.paid.currentMonth.count} {stats.paid.currentMonth.count === 1 ? 'bestätigter Eingang' : 'bestätigte Eingänge'}</p>
        </div>
      </article>
      <article className="surface dashboard-stat" aria-labelledby="dashboard-active">
        <div className="dashboard-stat__content" style={{ '--stagger-index': 3 } as CSSProperties}>
        <h2 id="dashboard-active">Aktive Lernende</h2>
        <DashboardNumber value={stats.people.activeStudents} display={activeValue} />
        </div>
      </article>

    <section className="surface dashboard-unpaid" aria-labelledby="dashboard-unpaid-title">
      <header className="dashboard-section-heading"><h2 id="dashboard-unpaid-title">Noch nicht gezahlt ({stats.open.count})</h2></header>
      {stats.open.count === 0 ? <EmptyState icon={CheckCheck} title="Keine offenen Forderungen" description="Hier erscheinen finalisierte Rechnungen mit offenem Restbetrag." /> : <ul className="dashboard-open-list">
        {stats.open.items.slice(0, 8).map((item) => <li key={item.invoiceId}><button className="dashboard-open-row" onClick={() => onOpenInvoice(item.invoiceId)}>
          <span className="dashboard-open-row__person"><strong className="numeric">{item.number}</strong><span>{item.recipientLabel}</span><small>{item.studentLabel}</small></span>
          <strong className="dashboard-open-row__amount numeric">{euro.format(item.openCents / 100)}</strong>
          <span className="dashboard-open-row__dates"><StatusChip status={item.isOverdue ? 'overdue' : 'sent'}>{item.isOverdue ? `${days(item.daysOverdue)} überfällig` : item.daysUntilDue === 0 ? 'Heute fällig' : `Fällig in ${days(item.daysUntilDue, true)}`} · {formatDate(item.dueDate)}</StatusChip><small>Rechnung vom {formatDate(item.invoiceDate)} · seit {days(item.daysSinceInvoice, true)} offen</small></span>
          <span className={`dashboard-deadline${item.isOverdue ? ' dashboard-deadline--overdue' : ''}`} aria-hidden="true" style={{ '--progress': `${dashboardDeadlineProgress(item) * 100}%` } as CSSProperties}><i /></span>
        </button></li>)}
      </ul>}
      {(stats.open.count > 8 || stats.drafts.totalCount > 0) && <footer className="dashboard-unpaid__footer">
        {stats.open.count > 8 && <button className="button button--text" onClick={() => onShowClaims('unpaid')}>Alle in Rechnungen anzeigen</button>}
        {stats.drafts.totalCount > 0 && <p className="dashboard-drafts numeric">
          {stats.drafts.totalCount} {stats.drafts.totalCount === 1 ? 'Entwurf' : 'Entwürfe'} · {euro.format(stats.drafts.totalCents / 100)}
          {stats.drafts.uncalculableCount > 0 && <> · {stats.drafts.uncalculableCount} ohne berechenbaren Betrag</>}
        </p>}
      </footer>}
    </section>

    <DashboardMonthlyChart monthly={stats.monthly} paid={stats.paid} onYearChange={setYear} currentDate={now} />
    </div>
    {showBackup && <section className="surface dashboard-backup" aria-labelledby="dashboard-backup-title"><div><h2 id="dashboard-backup-title">Zeit für ein Backup</h2><p>Sichere deinen gespeicherten Bestand als JSON-Datei außerhalb dieses Browserprofils.</p></div><button className="button button--tonal" onClick={onExport}><Download aria-hidden="true" /> JSON exportieren</button></section>}
  </div>
}



