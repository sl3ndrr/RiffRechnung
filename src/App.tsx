import { allocatePayment, createCorrectionDraft, resolveDocumentConflicts } from './lib/documents'
import { prepareUndoChangeState, undoChangeState, type UndoChange, type UndoPackage } from './lib/undo'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Guardian, Invoice, InvoiceDraft, InvoiceStatus, PageKey, Settings as SettingsType, Student, ThemeMode } from './types'
import { Invoices, type InvoiceListRequest } from './views/Invoices'
import { Dashboard } from './views/Dashboard'
import { InvoiceEditor } from './views/InvoiceEditor'
import { People } from './views/People'
import { Settings } from './views/Settings'
import { StorageRecovery } from './views/StorageRecovery'
import { ImportReview, type ImportReviewData } from './views/ImportReview'
import { inspectImportBytes, type ImportPreview } from './lib/importState'
import { requireSuccess } from './lib/result'
import { prepareInvoiceCopy, prepareInvoicePeriod, prepareNewInvoice, saveGuardianState, saveInvoiceState, saveSettingsState, changeThemeState, saveStudentState } from './lib/commands'
import { previewInvoicePeriod, type InvoicePeriodTemplate } from './lib/invoicePeriod'
import { ResetDialog } from './components/ResetDialog'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ToastRegion } from './components/ToastRegion'
import { InvoicePrint } from './components/InvoicePrint'
import { createEmptyInvoiceDraft, invoiceDraftFields } from './lib/invoiceDrafts'
import { downloadText } from './lib/downloads'
import { statusLabel } from './lib/invoiceOutput'
import { changeInvoiceStatus } from './lib/invoiceActions'
import { FINALIZED_INVOICE_BLOCKED, isFinalizedInvoice } from './lib/safety'
import { WorkspaceShell } from './components/WorkspaceShell'
import { useInvoicePrint } from './hooks/useInvoicePrint'
import { useLocalWorkspace } from './hooks/useLocalWorkspace'
import { useToasts } from './hooks/useToasts'
import { useThemeChange } from './hooks/useThemeChange'
import { useMotionPresence } from './hooks/useMotionPresence'

interface Confirmation {
  title: string
  message: string
  label: string
  cancelLabel?: string
  danger?: boolean
  action: () => void | Promise<void>
}

interface InvoiceEditorState {
  open: boolean
  draft: InvoiceDraft
  editing: boolean
  period?: InvoicePeriodTemplate
}

function WorkspaceSlot({
  name,
  page,
  leaving,
  keep = false,
  children,
}: {
  name: PageKey
  page: PageKey
  leaving: PageKey | null
  keep?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const active = page === name
  const present = useMotionPresence(active, ref)
  const exiting = !active && leaving === name && present
  if (!active && !exiting && !keep) return null
  const finishEnter = () => {
    if (ref.current?.dataset.motion === 'enter') ref.current.dataset.motion = 'ready'
  }
  return (
    <div
      ref={ref}
      className="workspace-slot"
      data-page={name}
      data-motion={active ? 'enter' : exiting ? 'exit' : undefined}
      hidden={!active && !exiting}
      inert={!active}
      aria-hidden={!active || undefined}
      onFocusCapture={finishEnter}
      onPointerDownCapture={finishEnter}
    >
      {children}
    </div>
  )
}

function App() {
  const [mode, setMode] = useState<'real' | 'demo'>('real')
  return <Workspace key={mode} mode={mode} onModeChange={setMode} />
}

function Workspace({ mode, onModeChange }: { mode: 'real' | 'demo'; onModeChange: (mode: 'real' | 'demo') => void }) {
  const [settingsEpoch, setSettingsEpoch] = useState(0)
  const [settingsDirty, setSettingsDirty] = useState(false)
  const [{ page, leaving }, setNavigation] = useState<{ page: PageKey; leaving: PageKey | null }>({
    page: 'dashboard',
    leaving: null,
  })
  const setPage = (next: PageKey) => setNavigation((current) =>
    next === current.page ? current : { page: next, leaving: current.page },
  )
  const [invoicesVisited, setInvoicesVisited] = useState(false)
  useEffect(() => {
    if (page === 'invoices') setInvoicesVisited(true)
  }, [page])
  const [invoiceListRequest, setInvoiceListRequest] = useState<InvoiceListRequest | null>(null)
  const [createPerson, setCreatePerson] = useState(false)
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null)
  const [editorDirty, setEditorDirty] = useState(false)
  const { toasts, toast, dismissToast, clearUndoToasts } = useToasts()
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [importReview, setImportReview] = useState<ImportReviewData | null>(null)
  const mainContentRef = useRef<HTMLElement | null>(null)
  const focusResetDestination = useRef(false)

  const { session, state, stateRef, recovery, pendingWrites, commit, restore, reset, exportBackup,
    saveStateLabel, localSaveError, externalChangeDetected, savedAt, lastBackupAt } = useLocalWorkspace(mode, toast)
  const [editor, setEditor] = useState<InvoiceEditorState>({ open: false, draft: createEmptyInvoiceDraft(state.settings), editing: false })

  const { print, printRequest, handlePrintReady, handlePrintError } = useInvoicePrint(stateRef, toast, setConfirmation)

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!editorDirty && !settingsDirty && saveStateLabel !== 'saving' && saveStateLabel !== 'error') return
      event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [editorDirty, saveStateLabel, settingsDirty])

  const openNewInvoice = useCallback(() => {
    const result = prepareNewInvoice(stateRef.current)
    if (!result.ok) return toast(result.errors.map((error) => error.message).join(' '), 'error')
    setEditor({ open: true, draft: result.value, editing: false })
  }, [stateRef, toast])

  const editInvoice = (invoice: Invoice) => {
    // The editor is available for every draft. A legacy/output snapshot alone
    // must not hide a still editable draft; the domain command remains the
    // final guard against changes to issued documents.
    if (isFinalizedInvoice(invoice)) return toast(FINALIZED_INVOICE_BLOCKED, 'error')
    setEditor({
      open: true,
      editing: true,
      draft: {
        id: invoice.id,
        correction: invoice.correction,
        ...invoiceDraftFields(invoice),
      },
    })
  }

  const saveInvoice = async (draft: InvoiceDraft, finalize: boolean) => {
    const saved = await commit((current) => requireSuccess(saveInvoiceState(current, draft, finalize, undefined, Boolean(editor.period))), finalize ? 'Rechnung finalisiert' : 'Rechnungsentwurf gespeichert', 'invoice', draft.id)
    if (!saved) return
    setEditor((current) => ({ ...current, open: false }))
    setEditorDirty(false)
    setPage('invoices')
    setSelectedInvoiceId(draft.id ?? stateRef.current.invoices.at(-1)?.id ?? null)
    toast(finalize ? 'Rechnung finalisiert.' : 'Entwurf gespeichert.', 'success')
  }

  const startCorrection = async (invoice: Invoice, reason: string) => {
    let draftId: string | undefined
    if (await commit((current) => {
      const next = createCorrectionDraft(current, invoice.id, reason)
      draftId = next.invoices.at(-1)?.id
      return next
    }, 'Korrekturentwurf angelegt', 'invoice', invoice.id)) {
      const draft = stateRef.current.invoices.find((entry) => entry.id === draftId)
      if (draft) { setSelectedInvoiceId(draft.id); editInvoice(draft) }
    }
  }

  const setInvoiceStatus = async (invoice: Invoice, status: InvoiceStatus, paymentDay?: string) => {
    const message = status === 'paid' && paymentDay ? 'Zahlungstag ' + paymentDay + ' erfasst' : 'Rechnungsstatus auf ' + statusLabel[status] + ' gesetzt'
    if (await commit((current) => changeInvoiceStatus(current, invoice.id, status, new Date().toISOString(), paymentDay), message, 'invoice', invoice.id)) {
      toast(status === 'paid' && paymentDay ? 'Zahlung erfasst.' : 'Status aktualisiert.', 'success')
    }
  }

  const duplicateInvoice = (invoice: Invoice) => {
    const result = prepareInvoiceCopy(stateRef.current, invoice.id)
    if (!result.ok) return toast(result.errors.map((error) => error.message).join(' '), 'error')
    setEditor({ open: true, editing: false, draft: result.value })
  }

  const nextPeriod = (invoice: Invoice) => {
    const result = prepareInvoicePeriod(stateRef.current, invoice.id)
    if (!result.ok) return toast(result.errors.map((error) => error.message).join(' '), 'error')
    try {
      const period = result.value
      setEditor({ open: true, editing: false, period, draft: previewInvoicePeriod(period).draft })
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Der Zeitraum konnte nicht vorbereitet werden.', 'error')
    }
  }

  const commitUndoChange = async (change: UndoChange, label: string, message: string, ariaLabel: string) => {
    let undo: UndoPackage | undefined
    const entityType = change.kind === 'guardian' || change.kind === 'student' ? 'person' : 'invoice'
    const saved = await commit((current) => {
      const prepared = requireSuccess(prepareUndoChangeState(current, change))
      undo = prepared.undo
      return prepared.state
    }, label, entityType, change.id, () => undo ? `${undo.token}-apply` : undefined)
    if (!saved || !undo) return false
    const captured = undo
    const undoLabel = change.kind === 'archive' ? 'Archivänderung rückgängig gemacht' : 'Löschen rückgängig gemacht'
    toast(`${message} Rückgängig möglich.`, 'success', { durationMs: 10_000, action: {
      label: 'Rückgängig', ariaLabel,
      onClick: async () => {
        if (await commit((current) => requireSuccess(undoChangeState(current, captured)), undoLabel, entityType, change.id, captured.token)) {
          toast(`${undoLabel}.`, 'success')
        }
      },
    } })
    return true
  }

  const requestDeleteInvoice = (invoice: Invoice) => {
    if (isFinalizedInvoice(invoice)) {
      const archived = stateRef.current.invoiceAdministration.find((entry) => entry.versionId === invoice.versionId)?.archived ?? false
      void commitUndoChange({ kind: 'archive', id: invoice.id, archived: !archived }, archived ? 'Beleg aus Archiv geholt' : 'Beleg archiviert',
        archived ? 'Beleg aus Archiv geholt.' : 'Beleg archiviert.', `Archivänderung von ${invoice.number} rückgängig machen`)
      return
    }
    setConfirmation({
      title: 'Entwurf löschen?',
      message: 'Der Entwurf und seine Positionen werden dauerhaft aus diesem Browser entfernt. Es wurde noch keine Rechnungsnummer verbraucht.',
      label: 'Entwurf löschen', danger: true,
      action: async () => {
        if (!await commitUndoChange({ kind: 'draft', id: invoice.id }, 'Rechnungsentwurf gelöscht', 'Entwurf gelöscht.', 'Löschen von Entwurf rückgängig machen')) return
        setSelectedInvoiceId(null)
      },
    })
  }

  const saveGuardian = async (guardian: Guardian): Promise<boolean> => {
    const exists = stateRef.current.guardians.some((item) => item.id === guardian.id)
    const saved = await commit((current) => requireSuccess(saveGuardianState(current, guardian)), exists ? 'Erziehungsberechtigte Person aktualisiert' : 'Erziehungsberechtigte Person angelegt', 'person', guardian.id)
    if (saved) toast(exists ? 'Kontakt aktualisiert.' : 'Kontakt angelegt.', 'success')
    return saved
  }

  const saveStudent = async (student: Student): Promise<boolean> => {
    const exists = stateRef.current.students.some((item) => item.id === student.id)
    const saved = await commit((current) => requireSuccess(saveStudentState(current, student)), exists ? 'Lernende Person aktualisiert' : 'Lernende Person angelegt', 'person', student.id)
    if (saved) toast(exists ? 'Lernende Person aktualisiert.' : 'Lernende Person angelegt.', 'success')
    return saved
  }

  const deleteGuardian = (guardian: Guardian) => setConfirmation({
    title: `${guardian.name} löschen?`,
    message: 'Die Person wird aus Stammdaten, Zuordnungen und offenen Entwürfen entfernt. Finalisierte Rechnungen behalten ihren eingefrorenen Empfängerstand.',
    label: 'Kontakt löschen', danger: true,
    action: async () => {
      await commitUndoChange({ kind: 'guardian', id: guardian.id }, 'Erziehungsberechtigte Person gelöscht', 'Kontakt gelöscht.', `Löschen von ${guardian.name} rückgängig machen`)
    },
  })

  const deleteStudent = (student: Student) => setConfirmation({
    title: `${student.name} löschen?`,
    message: 'Die lernende Person und zugehörige Positionen in normalen Entwürfen werden entfernt. Originalbelege und Korrekturentwürfe bleiben erhalten; dort ist gegebenenfalls eine Neuzuordnung nötig.',
    label: 'Lernende Person löschen', danger: true,
    action: async () => {
      await commitUndoChange({ kind: 'student', id: student.id }, 'Lernende Person gelöscht', 'Lernende Person gelöscht.', `Löschen von ${student.name} rückgängig machen`)
    },
  })

  const exportRecoveryData = () => {
    if (recovery?.rawData == null) return
    downloadText(`riffrechnung-beschaedigte-lokaldaten-${new Date().toISOString().slice(0, 10)}.txt`, recovery.rawData, 'text/plain')
    toast('Download der Rohdaten gestartet.', 'info')
  }

  const reviewPrevious = () => {
    try {
      const raw = session.previousRaw()
      if (raw === null) return toast('Keine vorherige lokale Version vorhanden.', 'info')
      const bytes = new TextEncoder().encode(raw)
      setImportReview({ bytes, result: inspectImportBytes(bytes), name: 'Vorheriger lokaler Stand' })
    } catch (error) { toast(error instanceof Error ? error.message : 'Vorherige Version nicht lesbar.', 'error') }
  }

  const importBackup = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      setImportReview({ bytes, result: inspectImportBytes(bytes), name: file.name })
    } catch (error) { toast(error instanceof Error ? error.message : 'Die Backup-Datei konnte nicht gelesen werden.', 'error') }
  }

  const applyRestore = async (preview: ImportPreview): Promise<boolean> => {
    if (!await restore(preview.rawData)) return false
    clearUndoToasts()
    setSettingsEpoch((value) => value + 1)
    setSettingsDirty(false)
    setSelectedInvoiceId(null)
    setInvoiceListRequest({ status: 'all' })
    setPage('dashboard')
    return true
  }

  const restoreImport = async (preview: ImportPreview) => {
    if (await applyRestore(preview)) setImportReview(null)
  }

  const resetAll = () => {
    if (pendingWrites.current) { toast('Bitte den laufenden Speichervorgang abwarten.', 'info'); return }
    setResetOpen(true)
  }
  const confirmReset = async () => {
    await reset()
    clearUndoToasts()
    setSettingsDirty(false)
    setEditorDirty(false)
    setEditor({ open: false, draft: createEmptyInvoiceDraft(stateRef.current.settings), editing: false })
    setSettingsEpoch((value) => value + 1)
    setSelectedInvoiceId(null)
    setInvoiceListRequest({ status: 'all' })
    setCreatePerson(false)
    setPage('dashboard')
    focusResetDestination.current = true
    toast(mode === 'demo' ? 'Beispieldaten zurückgesetzt.' : 'Der lokale Arbeitsbereich wurde zurückgesetzt.', 'success')
  }

  const saveSettings = useCallback((settings: Omit<SettingsType, 'theme'>) => commit((current) => requireSuccess(saveSettingsState(current, { ...settings, theme: current.settings.theme })), 'Einstellungen aktualisiert', 'settings'), [commit])
  const persistTheme = useCallback((theme: ThemeMode) => commit((current) => requireSuccess(changeThemeState(current, theme)), 'Farbschema geändert', 'settings'), [commit])
  const { theme, changeTheme } = useThemeChange(state.settings.theme, persistTheme)
  const guardSettings = (action: () => void | Promise<void>): void => {
    if (pendingWrites.current) { toast('Bitte den laufenden Speichervorgang abwarten.', 'info'); return }
    if (!settingsDirty) { void action(); return }
    setConfirmation({
      title: 'Ungespeicherte Einstellungen verwerfen?',
      message: 'Die Eingaben wurden noch nicht gespeichert. „Weiter bearbeiten“ erhält alle Formularwerte. Speichere sie mit „Jetzt speichern“, bevor du die Einstellungen verlässt.',
      label: 'Verwerfen', cancelLabel: 'Weiter bearbeiten', danger: true,
      action: () => {
        setSettingsEpoch((value) => value + 1)
        setSettingsDirty(false)
        return action()
      },
    })
  }
  const switchMode = () => guardSettings(async () => {
    await session.idle()
    onModeChange(mode === 'real' ? 'demo' : 'real')
  })
  const loadDemo = () => { void switchMode() }
  const closeEditor = () => {
    setEditor((current) => ({ ...current, open: false }))
    setEditorDirty(false)
  }
  const requestCloseEditor = () => {
    if (!editor.open || !editorDirty) return closeEditor()
    setConfirmation({
      title: 'Ungespeicherte Rechnungsänderungen verwerfen?',
      message: 'Die Eingaben wurden noch nicht gespeichert oder finalisiert. „Weiter bearbeiten“ erhält alle Formularwerte. „Verwerfen“ ändert keinen gespeicherten Beleg.',
      label: 'Verwerfen',
      cancelLabel: 'Weiter bearbeiten',
      danger: true,
      action: closeEditor,
    })
  }
  const setCurrentPage = (next: PageKey, afterNavigation?: () => void) => {
    if (editor.open && editorDirty && next !== page) {
      setConfirmation({
        title: 'Ungespeicherte Rechnungsänderungen verwerfen?',
        message: 'Die Eingaben wurden noch nicht gespeichert oder finalisiert. „Weiter bearbeiten“ erhält alle Formularwerte. „Verwerfen“ ändert keinen gespeicherten Beleg.',
        label: 'Verwerfen',
        cancelLabel: 'Weiter bearbeiten',
        danger: true,
        action: () => {
          closeEditor()
          setPage(next)
          afterNavigation?.()
          requestAnimationFrame(() => mainContentRef.current?.focus())
        },
      })
      return
    }
    const navigate = () => {
      if (next !== page) setCreatePerson(false)
      setPage(next)
      afterNavigation?.()
    }
    if (next !== page) guardSettings(navigate)
    else navigate()
  }
  const showClaims = (status: 'unpaid' | 'overdue', id: string | null = null) => setCurrentPage('invoices', () => {
    setSelectedInvoiceId(id)
    setInvoiceListRequest({ status, focusFilter: id === null })
  })
  const saveStatus = mode === 'demo' ? 'Demo – nur in dieser Sitzung' : externalChangeDetected ? 'Speicherkonflikt' : settingsDirty || saveStateLabel === 'saving' ? 'Ungespeicherte Änderungen …' : saveStateLabel === 'error' ? 'Lokal nicht gespeichert' : !session.revision ? 'Noch nichts lokal gespeichert' : `Lokal gespeichert ${savedAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
  if (recovery) return (
    <>
      {localSaveError && <p role="alert">{localSaveError}</p>}
      <StorageRecovery recovery={recovery} onExport={exportRecoveryData} onImport={importBackup} onPrevious={reviewPrevious} />
      <ImportReview review={importReview} onClose={() => setImportReview(null)} current={{ invoices: state.invoices.length, people: state.students.length + state.guardians.length }} onApply={recovery.readOnly ? undefined : restoreImport} busy={saveStateLabel === 'saving'} />
      <ConfirmDialog open={Boolean(confirmation)} title={confirmation?.title ?? ''} message={confirmation?.message ?? ''} cancelLabel={confirmation?.cancelLabel} confirmLabel={confirmation?.label} danger={confirmation?.danger} onCancel={() => setConfirmation(null)} onConfirm={() => { const action = confirmation?.action; setConfirmation(null); action?.() }} />
      <ToastRegion messages={toasts} onDismiss={dismissToast} />
    </>
  )

  return (
    <div className="app-shell">
      {mode === 'demo' && <section className="demo-banner motion-fade" role="status">Demo – nur in dieser Sitzung. <button className="button button--tonal" onClick={() => void switchMode()}>Demo verlassen</button></section>}
      <WorkspaceShell theme={theme} page={page} settings={state.settings} mode={mode} draftCount={state.invoices.filter((invoice) => invoice.status === 'draft').length} lastBackupAt={lastBackupAt} saveStateLabel={saveStateLabel} saveStatus={saveStatus} onNavigate={setCurrentPage} onThemeChange={changeTheme}>
        {externalChangeDetected && <section className="external-update" role="alert"><div><strong>Änderungen in einem anderen Tab erkannt</strong><p>Dieser Tab zeigt nicht mehr den aktuellen Datenstand. Lade neu, bevor du weiterarbeitest.</p></div><button className="button button--tonal" type="button" onClick={() => window.location.reload()}>Aktuellen Stand neu laden</button></section>}
        {localSaveError && <section className="persistence-error" role="alert"><div><strong>Speichern fehlgeschlagen</strong><p>{localSaveError}</p></div><div className="button-row"><button className="button button--tonal" type="button" onClick={() => { void setCurrentPage('settings') }}>Einstellungen prüfen</button><button className="button button--text" type="button" onClick={exportBackup}>JSON-Backup exportieren</button></div></section>}

        <main ref={mainContentRef} id="main-content" tabIndex={-1}>
          <WorkspaceSlot name="dashboard" page={page} leaving={leaving}><Dashboard state={state} mode={mode} lastBackupAt={lastBackupAt} onNavigate={setCurrentPage} onNew={openNewInvoice} onNewPerson={() => setCurrentPage('people', () => setCreatePerson(true))} onOpenInvoice={(id) => showClaims('unpaid', id)} onShowClaims={showClaims} onExport={exportBackup} onLoadDemo={mode === 'real' ? loadDemo : undefined} /></WorkspaceSlot>
          <WorkspaceSlot name="invoices" page={page} leaving={leaving} keep={invoicesVisited}><Invoices visible={page === 'invoices'} listRequest={invoiceListRequest} onNavigate={setCurrentPage} onLoadDemo={mode === 'real' ? loadDemo : undefined} state={state} selectedId={selectedInvoiceId} onSelect={setSelectedInvoiceId} onNew={openNewInvoice} onEdit={editInvoice} onDuplicate={duplicateInvoice} onNextPeriod={nextPeriod} onDelete={requestDeleteInvoice} onSetStatus={setInvoiceStatus} onCorrection={startCorrection} onAllocatePayment={(paymentId, versionId, reason) => { void commit((current) => allocatePayment(current, paymentId, versionId, reason), 'Zahlung manuell zugeordnet', 'invoice') }} onResolveConflicts={(versionId, reason) => { void commit((current) => resolveDocumentConflicts(current, versionId, reason), 'Historische Abweichung geklärt', 'invoice') }} onPrint={print} /></WorkspaceSlot>
          <WorkspaceSlot name="people" page={page} leaving={leaving}><People visible={page === 'people'} initialCreate={createPerson ? state.guardians.length ? 'student' : 'guardian' : undefined} state={state} onSaveGuardian={saveGuardian} onSaveStudent={saveStudent} onDeleteGuardian={deleteGuardian} onDeleteStudent={deleteStudent} /></WorkspaceSlot>
          <WorkspaceSlot name="settings" page={page} leaving={leaving} keep><Settings theme={theme} key={settingsEpoch} state={state} onDirty={setSettingsDirty} onSave={saveSettings} onThemeChange={changeTheme} onExport={exportBackup} onImport={importBackup} onReset={resetAll} onPrevious={reviewPrevious} /></WorkspaceSlot>
        </main>
      </WorkspaceShell>

      <ResetDialog open={resetOpen} demo={mode === 'demo'} onClose={() => setResetOpen(false)} onExport={exportBackup} onReset={confirmReset} returnFocusTo={() => {
        if (!focusResetDestination.current) return null
        focusResetDestination.current = false
        return mainContentRef.current?.querySelector<HTMLElement>('[data-page="dashboard"]:not([hidden]) h1') ?? null
      }} />
      <ImportReview review={importReview} onClose={() => setImportReview(null)} current={{ invoices: state.invoices.length, people: state.students.length + state.guardians.length }} onApply={restoreImport} busy={saveStateLabel === 'saving'} />
      <InvoiceEditor state={state} open={editor.open} draft={editor.draft} editing={editor.editing} period={editor.period} guardians={state.guardians} students={state.students} settings={state.settings} onClose={requestCloseEditor} onDirtyChange={setEditorDirty} onSave={saveInvoice} />
      <ConfirmDialog open={Boolean(confirmation)} title={confirmation?.title ?? ''} message={confirmation?.message ?? ''} cancelLabel={confirmation?.cancelLabel} confirmLabel={confirmation?.label} danger={confirmation?.danger} onCancel={() => setConfirmation(null)} onConfirm={() => { const action = confirmation?.action; setConfirmation(null); action?.() }} />
      <ToastRegion messages={toasts} onDismiss={dismissToast} />
      <div className="print-root"><InvoicePrint invoice={printRequest?.invoice ?? null} guardians={printRequest?.guardians ?? []} students={printRequest?.students ?? []} settings={printRequest?.settings ?? state.settings} requestId={printRequest?.id} includeGiroCode={printRequest?.includeGiroCode} onPrintReady={handlePrintReady} onPrintError={handlePrintError} /></div>
    </div>
  )
}

export default App



