import { InvoiceDetail } from './InvoiceDetail'
import { localToday } from '../lib/calendar'
import { invoiceTotalCents, sumCents } from '../lib/money'
import { HistoricalSnapshotEvidence, type DocumentHistoryActions } from '../components/DocumentHistory'
import { activeInvoices, isActiveClaim, openCents, selectedInvoices } from '../lib/documents'
import { isFinalizedInvoice } from '../lib/safety'
import { Component, createRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Copy, Edit3, FilePlus2, MoreVertical, Printer, Search, Trash2 } from 'lucide-react'
import type { AppState, Invoice, InvoiceStatus, PageKey } from '../types'
import { StatusChip } from '../components/StatusChip'
import { EmptyState } from '../components/EmptyState'
import { calculateInvoiceMenuPosition, type InvoiceMenuAction, type InvoiceMenuPosition, runInvoiceMenuAction } from '../lib/invoiceMenu'
import { billingPeriodFromItems, effectiveStatus, guardianName, sortInvoices, statusLabel, studentName } from '../lib/invoiceOutput'
import { isInvoiceSetupComplete } from '../lib/invoiceSetup'
import { euro, formatDate, parseDate } from '../lib/utils'
import { invoiceTotal } from '../lib/money'
import { useReducedMotion } from '../hooks/useReducedMotion'

const formatMonth = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' })
const monthLabel = (month: string) => formatMonth.format(new Date(month + '-01T12:00:00'))

interface InvoiceWorkspaceProps {
  selected: Invoice | null
  visible: boolean
  reduced: boolean
  children: ReactNode
}
interface HeaderVisual {
  number: string
  amount: string
  position: CSSProperties
}

class InvoiceWorkspace extends Component<InvoiceWorkspaceProps, { visual: HeaderVisual | null; sequence: number }> {
  private root = createRef<HTMLDivElement>()
  private timer = 0
  private layoutObserver?: ResizeObserver
  state = { visual: null as HeaderVisual | null, sequence: 0 }

  getSnapshotBeforeUpdate(previous: InvoiceWorkspaceProps): HeaderVisual | null {
    const { reduced, visible, selected } = this.props
    const workspace = this.root.current
    if (reduced || !visible || !previous.visible || !previous.selected || previous.selected.id === selected?.id || !workspace) return null
    const detail = workspace.querySelector<HTMLElement>('.invoice-detail')
    if (!detail) return null
    const header = detail.querySelector('.invoice-detail__header')?.getBoundingClientRect()
    if (!header) return null
    const origin = workspace.getBoundingClientRect()
    return {
      number: previous.selected.number ?? 'Entwurf',
      amount: euro.format(invoiceTotal(previous.selected)),
      position: { left: header.left - origin.left, top: header.top - origin.top, width: header.width },
    }
  }

  componentDidUpdate(previous: InvoiceWorkspaceProps, _state: unknown, visual: HeaderVisual | null) {
    if (previous.selected?.id !== this.props.selected?.id || !this.props.visible || this.props.reduced) {
      this.stopWatching()
      if (this.state.visual || visual) this.setState(({ sequence }) => ({ visual, sequence: sequence + 1 }))
      if (visual && this.root.current) {
        const workspace = this.root.current
        const duration = Number.parseFloat(getComputedStyle(workspace).getPropertyValue('--motion-fast'))
        const { width, height } = workspace.getBoundingClientRect()
        this.timer = window.setTimeout(this.discardVisual, duration)
        window.addEventListener('scroll', this.discardVisual, true)
        window.addEventListener('resize', this.discardVisual)
        this.layoutObserver = new ResizeObserver(([{ contentRect }]) => {
          if (Math.abs(contentRect.width - width) > 1 || Math.abs(contentRect.height - height) > 1) this.discardVisual()
        })
        this.layoutObserver.observe(workspace)
      }
    }
  }

  componentWillUnmount() {
    this.stopWatching()
  }

  private stopWatching() {
    window.clearTimeout(this.timer)
    this.layoutObserver?.disconnect()
    this.layoutObserver = undefined
    window.removeEventListener('scroll', this.discardVisual, true)
    window.removeEventListener('resize', this.discardVisual)
  }

  private discardVisual = () => {
    this.stopWatching()
    this.setState({ visual: null })
  }

  render() {
    const { visual, sequence } = this.state
    return (
      <div ref={this.root} className={`invoice-workspace ${this.props.selected ? 'invoice-workspace--detail' : ''}`}>
        {this.props.children}
        {visual && this.props.visible && !this.props.reduced && (
          <div key={sequence} className="invoice-detail-exit numeric" style={visual.position} inert aria-hidden="true" onAnimationEnd={this.discardVisual}>
            <strong>{visual.number}</strong><span>{visual.amount}</span>
          </div>
        )}
      </div>
    )
  }
}

export interface InvoiceListRequest {
  status: 'all' | 'unpaid' | 'overdue'
  focusFilter?: boolean
}

interface InvoicesProps extends DocumentHistoryActions {
  listRequest: InvoiceListRequest | null
  state: AppState
  visible: boolean
  onNavigate: (page: PageKey) => void
  onLoadDemo?: () => void
  selectedId: string | null
  onSelect: (id: string | null) => void
  onNew: () => void
  onEdit: (invoice: Invoice) => void
  onDuplicate: (invoice: Invoice) => void
  onNextPeriod: (invoice: Invoice) => void
  onDelete: (invoice: Invoice) => void
  onSetStatus: (invoice: Invoice, status: InvoiceStatus, paymentDay?: string) => void
  onPrint: (invoice: Invoice) => void
}

export function Invoices({ state, visible, listRequest, onNavigate, onLoadDemo, selectedId, onSelect, onNew, onEdit, onDuplicate, onNextPeriod, onDelete, onSetStatus, onPrint, onCorrection, onAllocatePayment, onResolveConflicts }: InvoicesProps) {
  const reduced = useReducedMotion()
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [compactList, setCompactList] = useState(() => window.matchMedia('(max-width: 640px)').matches)
  const invoices = useMemo(() => selectedInvoices(state), [state])
  const [status, setStatus] = useState<'all' | 'unpaid' | InvoiceStatus>(listRequest?.status ?? 'all')
  const [year, setYear] = useState('all')
  const [month, setMonth] = useState('all')
  const [collapsedMonths, setCollapsedMonths] = useState<Record<string, boolean>>({})
  const [menu, setMenu] = useState<{ invoiceId: string; trigger: HTMLButtonElement } | null>(null)
  const [menuPosition, setMenuPosition] = useState<InvoiceMenuPosition | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const detailTriggerRef = useRef<HTMLElement | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const statusFiltersRef = useRef<HTMLDivElement>(null)
  const listScroll = useRef<HTMLDivElement>(null)
  const lastScrollTop = useRef(0)
  const returnFrame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(returnFrame.current), [])
  useLayoutEffect(() => {
    if (visible && listScroll.current) listScroll.current.scrollTop = lastScrollTop.current
  }, [visible])
  const resetFilters = useCallback((filter: InvoiceListRequest['status'] = 'all') => {
    setSearch('')
    setStatus(filter)
    setYear('all')
    setMonth('all')
    setShowArchived(false)
  }, [])
  useLayoutEffect(() => {
    if (!listRequest) return
    resetFilters(listRequest.status)
    setCollapsedMonths((current) => Object.keys(current).length ? {} : current)
    detailTriggerRef.current = null
    lastScrollTop.current = 0
    if (listScroll.current) listScroll.current.scrollTop = 0
    if (!listRequest.focusFilter) return
    const frame = requestAnimationFrame(() => statusFiltersRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [listRequest, resetFilters])
  const selected = invoices.find((invoice) => invoice.id === selectedId) ?? null
  const menuInvoice = menu ? invoices.find((invoice) => invoice.id === menu.invoiceId) ?? null : null
  const years = [...new Set(invoices.map((invoice) => String(invoice.year)))].sort().reverse()
  const availableMonths = [...new Set(invoices.map(({ invoiceDate }) => invoiceDate.slice(0, 7)))]
    .filter((value) => year === 'all' || value.startsWith(year + '-')).sort().reverse()

  const searched = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('de-DE')
    return sortInvoices(invoices.filter((invoice) => {
      if (!showArchived && state.invoiceAdministration.some((admin) => admin.versionId === invoice.versionId && admin.archived)) return false
      if (year !== 'all' && String(invoice.year) !== year) return false
      if (month !== 'all' && !invoice.invoiceDate.startsWith(month + '-')) return false
      if (!needle) return true
      const haystack = [invoice.number, billingPeriodFromItems(invoice.items, invoice.invoiceDate), guardianName(invoice, state.guardians, state.students), studentName(invoice, state.students), ...invoice.items.map((item) => item.description)].join(' ').toLocaleLowerCase('de-DE')
      return haystack.includes(needle)
    }))
  }, [search, state, invoices, year, month, showArchived])
  const today = localToday()
  const statusDay = useMemo(() => parseDate(today), [today])
  const matchesStatus = useCallback((invoice: Invoice, filter: typeof status) => {
    if (filter === 'all') return true
    if (filter === 'unpaid' || filter === 'overdue') {
      const open = !invoice.archived && isActiveClaim(state, invoice) && openCents(state, invoice) > 0
      return open && (filter === 'unpaid' || effectiveStatus(invoice, statusDay) === 'overdue')
    }
    return effectiveStatus(invoice, statusDay) === filter
  }, [state, statusDay])
  const filtered = useMemo(() => searched.filter((invoice) => matchesStatus(invoice, status)), [searched, status, matchesStatus])
  const statusFilters: Array<{ value: typeof status; label: string }> = [
    { value: 'all', label: 'Alle' }, { value: 'unpaid', label: 'Offen' },
    ...Object.entries(statusLabel).map(([value, label]) => ({ value: value as InvoiceStatus, label })),
  ]
  const statusCounts = new Map(statusFilters.map(({ value }) => [value, searched.filter((invoice) => matchesStatus(invoice, value)).length]))
  const months = useMemo(() => {
    const groups = new Map<string, Invoice[]>()
    for (const invoice of filtered) {
      const key = invoice.invoiceDate.slice(0, 7)
      const group = groups.get(key) ?? []
      group.push(invoice)
      groups.set(key, group)
    }
    return [...groups].map(([key, entries]) => ({ key, entries, total: sumCents(entries.map(invoiceTotalCents)) / 100,
      label: monthLabel(key) }))
  }, [filtered])
  const currentMonth = today.slice(0, 7)
  const [entryList] = useState(filtered)
  const [entrySelection] = useState(selectedId)
  const [entryMonths] = useState(collapsedMonths)
  const [entering, setEntering] = useState(!reduced)
  if (entering && (!visible || reduced || entryList !== filtered || entrySelection !== selectedId || entryMonths !== collapsedMonths)) {
    setEntering(false)
  }
  const entryIndices = new Map(entering ? filtered.slice(0, 6).map(({ id }, index) => [id, index]) : [])


  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)')
    const update = () => setCompactList(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const updateMenuPosition = useCallback(() => {
    if (!menu || !menuRef.current) return
    if (!menu.trigger.isConnected) {
      setMenu(null)
      return
    }
    const anchorRect = menu.trigger.getBoundingClientRect()
    const menuRect = menuRef.current.getBoundingClientRect()
    setMenuPosition(calculateInvoiceMenuPosition(anchorRect, menuRect, {
      width: window.innerWidth,
      height: window.innerHeight,
    }))
  }, [menu])

  useLayoutEffect(() => {
    if (!menu) {
      setMenuPosition(null)
      return
    }
    updateMenuPosition()
  }, [menu, updateMenuPosition])

  useEffect(() => {
    if (!menu) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (menu.trigger.contains(target) || menuRef.current?.contains(target)) return
      setMenu(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setMenu(null)
      menu.trigger.focus()
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('resize', updateMenuPosition)
    window.addEventListener('scroll', updateMenuPosition, true)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('resize', updateMenuPosition)
      window.removeEventListener('scroll', updateMenuPosition, true)
    }
  }, [menu, updateMenuPosition])

  const toggleMenu = (button: HTMLButtonElement, invoice: Invoice) => {
    if (menu?.invoiceId === invoice.id) {
      setMenu(null)
      return
    }
    setMenuPosition(null)
    setMenu({ invoiceId: invoice.id, trigger: button })
  }

  const toggleMonth = (key: string, entries: Invoice[], trigger: HTMLButtonElement) => {
    if (entries.some((invoice) => invoice.id === selectedId)) detailTriggerRef.current = trigger
    if (entries.some((invoice) => invoice.id === menu?.invoiceId)) setMenu(null)
    setCollapsedMonths((current) => ({ ...current, [key]: !current[key] }))
  }

  const chooseMenuAction = (action: InvoiceMenuAction, invoice: Invoice) => {
    setMenu(null)
    runInvoiceMenuAction(action, invoice, { onEdit, onPrint, onDuplicate, onDelete })
  }

  const openDetails = useCallback((invoice: Invoice, trigger: HTMLElement | null) => {
    cancelAnimationFrame(returnFrame.current)
    setEntering(false)
    detailTriggerRef.current = trigger
    onSelect(invoice.id)
  }, [onSelect])
  const closeDetails = useCallback(() => {
    const trigger = detailTriggerRef.current ?? listScroll.current?.querySelector<HTMLButtonElement>('.invoice-detail-link[aria-current="true"]')
    detailTriggerRef.current = null
    onSelect(null)
    cancelAnimationFrame(returnFrame.current)
    returnFrame.current = requestAnimationFrame(() => {
      if (trigger?.isConnected && !trigger.closest('[hidden], [inert]') && trigger.getClientRects().length) trigger.focus({ preventScroll: true })
      else if (!searchRef.current?.closest('[hidden], [inert]')) searchRef.current?.focus()
    })
  }, [onSelect])

  useEffect(() => {
    if (!visible) { setMenu(null); return }
    if (!selected) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape' || menu) return
      event.preventDefault()
      closeDetails()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [closeDetails, menu, selected, visible])

  return (
    <div className="page invoice-page">
      <header className="page-header">
        <div><h1>Rechnungen</h1><p className="numeric">{state.invoices.length} Vorgänge · {euro.format(sumCents(activeInvoices(state).map(invoiceTotalCents)) / 100)} aktives Belegvolumen</p></div>
        <button className="button button--primary button--large" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); onNew() }}><FilePlus2 aria-hidden="true" /> Neue Rechnung</button>
      </header>

      {!state.invoices.length && (!isInvoiceSetupComplete(state.settings) || !state.students.length) && <section className="notice" aria-label="Einrichtung">
        <p>Für die erste Rechnung Absender und Konto hinterlegen und eine lernende Person anlegen.</p>
        <div className="button-row"><button className="button button--text" onClick={() => onNavigate('settings')}>Absender &amp; Konto</button><button className="button button--text" onClick={() => onNavigate('people')}>Personen anlegen</button></div>
      </section>}
      {onLoadDemo && !state.invoices.length && <button className="button button--text" onClick={onLoadDemo}>Mit Beispieldaten testen</button>}

      <section className="filter-bar" aria-label="Rechnungen filtern"><label><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /> Archivierte anzeigen</label>
        <label className="search-field">
          <Search aria-hidden="true" />
          <span className="sr-only">Rechnungen durchsuchen</span>
          <input ref={searchRef} id="invoice-search" type="search" placeholder="Suchen …" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="select-field select-field--compact"><span className="sr-only">Jahr</span><select value={year} onChange={(event) => { setYear(event.target.value); setMonth('all') }}><option value="all">Alle Jahre</option>{years.map((item) => <option value={item} key={item}>{item}</option>)}</select><ChevronDown aria-hidden="true" /></label>
        <label className="select-field select-field--compact"><span className="sr-only">Rechnungsmonat</span><select value={month} onChange={(event) => setMonth(event.target.value)}><option value="all">Alle Monate</option>{availableMonths.map((value) => <option key={value} value={value}>{monthLabel(value)}</option>)}</select><ChevronDown aria-hidden="true" /></label>
      </section>

      <div ref={statusFiltersRef} className="invoice-status-filters" role="group" aria-label="Statusfilter" aria-describedby="invoice-status-count-hint">
        {statusFilters.map(({ value, label }) => <button key={value} type="button" className={`invoice-filter-chip invoice-filter-chip--${value}`} aria-pressed={status === value} onClick={() => setStatus(value)}>{label} <span className="numeric">{statusCounts.get(value)}</span></button>)}
      </div>
      <p className="sr-only" id="invoice-status-count-hint">Die Statuszähler berücksichtigen Suche, Zeitraum und Archivfilter. Wähle einen Status, um die entsprechenden Rechnungen anzuzeigen.</p>

      {!state.invoices.length ? (
        <section className="surface">
          <EmptyState icon={FilePlus2} title="Die erste Rechnung wartet" description="Sobald eine lernende Person angelegt ist, kannst du Unterrichtspositionen erfassen und die Rechnung finalisieren." />
        </section>
      ) : (
        <InvoiceWorkspace selected={selected} visible={visible} reduced={reduced}>
          <section className="surface invoice-list-card">
            <div className="invoice-list-summary"><span role="status">{filtered.length} Ergebnisse · {months.length} {months.length === 1 ? 'Monat' : 'Monate'}</span><div className="button-row">{months.length > 1 && <><button className="button button--text" type="button" onClick={() => setCollapsedMonths({})}>Alle Monate öffnen</button><button className="button button--text" type="button" onClick={(event) => { setMenu(null); detailTriggerRef.current = event.currentTarget; setCollapsedMonths((current) => ({ ...current, ...Object.fromEntries(months.map(({ key }) => [key, key !== currentMonth])) })) }}>Ältere Monate einklappen</button></>}{filtered.length > 0 && (search || status !== 'all' || year !== 'all' || month !== 'all' || showArchived) && <button className="button button--text" onClick={() => resetFilters()}>Filter zurücksetzen</button>}</div></div>
            <div ref={listScroll} onScroll={(event) => { if (visible) lastScrollTop.current = event.currentTarget.scrollTop }} className="table-scroll invoice-month-scroll" tabIndex={0} role="region" aria-label="Rechnungsliste nach Monaten">
              <table className="data-table invoice-list-table" onFocusCapture={() => setEntering(false)} onAnimationEnd={(event) => {
                if (event.animationName === 'invoice-row-reveal' && event.target instanceof HTMLElement && event.target.closest('tr')?.dataset.entryIndex === String(entryIndices.size - 1)) setEntering(false)
              }}>
                <thead><tr><th>Rechnung <span className="sr-only">(Rechnungsdatum, neueste zuerst)</span></th><th>Empfänger / Lernende</th><th>Zeitraum</th><th>Status</th><th className="align-right">Betrag</th><th><span className="sr-only">Aktion</span></th></tr></thead>
                {months.map((month) => <tbody key={month.key}>
                  <tr className="invoice-month-heading"><th colSpan={compactList ? 4 : 6} scope="rowgroup"><button type="button" aria-expanded={!collapsedMonths[month.key]} aria-label={`${month.label}: ${month.entries.length} Rechnungen, ${euro.format(month.total)}`} onClick={(event) => toggleMonth(month.key, month.entries, event.currentTarget)}>
                    <ChevronDown aria-hidden="true" /><strong>{month.label}</strong><span>{month.entries.length} {month.entries.length === 1 ? 'Rechnung' : 'Rechnungen'}</span><b className="numeric">{euro.format(month.total)}</b>
                  </button></th></tr>
                  {!collapsedMonths[month.key] && month.entries.map((invoice) => {
                  const actualStatus = effectiveStatus(invoice)
                  const period = invoice.versionId ? invoice.period : billingPeriodFromItems(invoice.items, invoice.invoiceDate)
                  const entryIndex = entryIndices.get(invoice.id)
                  return (
                    <tr className={`invoice-data-row ${invoice.id === selectedId ? 'is-selected' : ''}`} data-entry-index={entryIndex} style={entryIndex === undefined ? undefined : { '--stagger-index': entryIndex } as CSSProperties} key={invoice.id} onClick={(event) => openDetails(invoice, event.currentTarget.querySelector<HTMLButtonElement>('.invoice-detail-link'))}>
                      <td><div className="invoice-row-content"><button className="button button--text invoice-detail-link numeric" aria-current={invoice.id === selectedId ? true : undefined} type="button" onClick={(event) => { event.stopPropagation(); openDetails(invoice, event.currentTarget) }}>{invoice.number ?? 'Entwurf'}</button>{invoice.versionId && !isActiveClaim(state, invoice) && <small>Ersetzt</small>}<small>{formatDate(invoice.invoiceDate)}</small><StatusChip className="invoice-cell-status" status={actualStatus}>{statusLabel[actualStatus]}</StatusChip></div></td>
                      <td><div className="invoice-row-content">{guardianName(invoice, state.guardians, state.students)}<small>{invoice.status === 'draft' && !(invoice.snapshot ?? invoice.draftPrintSnapshot)?.students.some((student) => student.name) ? 'Noch keine Lernenden gewählt' : studentName(invoice, state.students)}</small></div></td>
                      <td><div className="invoice-row-content">{period}</div></td>
                      <td><div className="invoice-row-content"><StatusChip status={actualStatus}>{statusLabel[actualStatus]}</StatusChip></div></td>
                      <td className="align-right"><div className="invoice-row-content"><strong className="numeric">{euro.format(invoiceTotal(invoice))}</strong></div></td>
                      <td className="invoice-row-actions" onClick={(event) => event.stopPropagation()}>
                        <div className="invoice-row-menu">
                          <button className="icon-button icon-button--small" type="button" aria-haspopup="menu" aria-expanded={menu?.invoiceId === invoice.id} aria-controls={`invoice-menu-${invoice.id}`} onClick={(event) => toggleMenu(event.currentTarget, invoice)} aria-label={`Aktionen für ${invoice.number ?? 'Entwurf'} öffnen`}><MoreVertical aria-hidden="true" /></button>
                        </div>
                      </td>
                    </tr>
                  )
                })}</tbody>)}
              </table>
            </div>
            {!filtered.length && <EmptyState icon={Search} title="Nichts gefunden" description="Passe Suche oder Filter an, um andere Rechnungen zu sehen." action={<button className="button button--tonal" type="button" onClick={() => { resetFilters(); searchRef.current?.focus() }}>Filter zurücksetzen</button>} />}
          </section>

          {selected && (
            <InvoiceDetail
              key={selected.id}
              invoice={selected}
              visible={visible}
              state={state}
              onClose={closeDetails}
              onEdit={() => onEdit(selected)}
              onDuplicate={() => onDuplicate(selected)}
              onNextPeriod={() => onNextPeriod(selected)}
              onDelete={() => onDelete(selected)}
              onSetStatus={(next, paymentDay) => onSetStatus(selected, next, paymentDay)}
              onPrint={() => onPrint(selected)}
              onSelect={onSelect} onCorrection={onCorrection} onAllocatePayment={onAllocatePayment} onResolveConflicts={onResolveConflicts}
            />
          )}
        </InvoiceWorkspace>
      )}
      <HistoricalSnapshotEvidence state={state} />
      {visible && menu && menuInvoice && createPortal(
        <div
          className="invoice-kebab-menu"
          id={`invoice-menu-${menu.invoiceId}`}
          ref={menuRef}
          role="menu"
          style={{
            top: menuPosition?.top ?? 0,
            left: menuPosition?.left ?? 0,
            visibility: menuPosition ? 'visible' : 'hidden',
          }}
        >
          {!isFinalizedInvoice(menuInvoice) && <button type="button" role="menuitem" onClick={() => chooseMenuAction('edit', menuInvoice)}><Edit3 aria-hidden="true" /> Bearbeiten</button>}
          <button type="button" role="menuitem" onClick={() => chooseMenuAction('pdf', menuInvoice)}><Printer aria-hidden="true" /> {menuInvoice.status === 'draft' ? 'Vorschau' : 'PDF generieren'}</button>
          <button type="button" role="menuitem" onClick={() => chooseMenuAction('duplicate', menuInvoice)}><Copy aria-hidden="true" /> Duplizieren</button>
          <button className="is-danger" type="button" role="menuitem" onClick={() => chooseMenuAction('delete', menuInvoice)}><Trash2 aria-hidden="true" /> {isFinalizedInvoice(menuInvoice) ? 'Archivieren / zurückholen' : 'Löschen'}</button>
        </div>,
        document.body,
      )}
    </div>
  )
}
