import { WHITEBOARD_NAME } from '../../../whiteboard/src/shared/name'
import { basename, join, resolve } from 'node:path'
import { realpathSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import {
  createWhiteboardView,
  requestWhiteboardClose,
  whiteboardIsDirty,
} from '../../../whiteboard/src/main/whiteboard-main'
import { app, BrowserWindow, shell, WebContentsView } from 'electron'
import type { Rectangle, WebContents } from 'electron'

import {
  createDocsView,
  docsQueryDirty,
  markDocsNewBlank,
  queueDocsAiContent,
  queueDocsResultDoc,
  type ResultDoc,
  requestDocsClose,
  setActiveDocsResolver,
  teardownDocsRenderer,
} from '../../../docs/src/main/docs-main'
import type { AiDocContent } from '../../../docs/src/shared/ipc'
import {
  createMarkdownView,
  markdownIsDirty,
  requestMarkdownClose,
} from '../../../markdown/src/main/markdown-main'
import {
  createHtmlPresentView,
  createHtmlView,
  htmlHasInteraction,
  htmlIsDirty,
  requestHtmlClose,
} from '../../../html/src/main/html-main'
import {
  createPdfView,
  clearPdfDirty,
  pdfIsDirty,
  requestPdfClose,
  type PdfDraftAttachment,
} from '../../../pdf/src/main/pdf-main'
import {
  createSheetsView,
  nudgeQueuedWorkbook,
  queueWorkbookForView,
  requestSheetsClose,
  setActiveSheetsWebContents,
  setSheetsNewBlank,
  sheetsPendingEditCount,
} from '../../../sheets/src/main/sheets-main'
import {
  createSlidesView,
  requestSlidesClose,
  setActiveSlidesWebContents,
  slidesIsDirty,
} from '../../../slides/src/main/slides-main'
import { rendererUrl, safeExternalUrl } from '@lerche/electron-utils'
import {
  TAB_MEMORY_PRESSURE_CHANNEL,
  TAB_VISIBILITY_CHANNEL,
  type MemoryPressureLevel,
} from '@lerche/electron-utils/tab-visibility'
import type { DocumentTabKind, OpenDocumentTab, TabKind, TabSummary } from '../shared/tabs-api'
import { isSettledRect, tabStripHeight } from '../shared/tab-drag-geometry'
import { mostRecentlyActive } from './whiteboard-insert'
import { fileTitle } from './app-routing'
import {
  BLANK_DRAFT_COLLAPSE_MS,
  classifyMemoryZone,
  DEFAULT_IDLE_MS,
  defaultMaxLiveTabs,
  pressureLevelForZone,
  REGULATOR_SWEEP_INTERVAL_MS,
  sleepOrder,
  type MemorySnapshot,
  type MemoryZone,
  type SleepPolicy,
} from './tab-hibernation'

/** Lightweight metadata allowing an untouched blank draft to collapse to ~1 KB while backgrounded
 *  and seamlessly recreate its editor view when the user returns to the tab. */
export interface PreparedBlank {
  revive: () => { view: WebContentsView; filePath?: string }
  discard: () => void
}

export interface BlankDraftSpec {
  prepare?: () => Promise<PreparedBlank>
  /** Reserved suggested save path (Sheets / PDF) kept unique while collapsed */
  suggestedPath?: string
  /** Initial default folder (Whiteboard) */
  folder?: string
  /** Custom synchronous reviver for temp-backed blank drafts (Sheets / PDF) */
  revive?: () => { view: WebContentsView; filePath?: string } | null
}

/** a tab lifted out of the strip with its live view: what "Open in New Window",
 *  tear-off and dock hand back and forth between the shell and a detached window */
export interface DetachedTab {
  view: WebContentsView
  kind: TabKind
  title: string
  filePath?: string
}

interface TabRecord {
  id: string
  kind: TabKind
  /** null for the Home tab — it's rendered by the shell window's own webContents */
  view: WebContentsView | null
  title: string
  filePath?: string
  /** Cached canonical lookup key so multi-tab lookups avoid O(N) sync realpathSync calls */
  canonicalKey?: string
  /** chrome-free Present tab: no file, no editor menu or save/export targets */
  present?: boolean
  /** when the tab last became or stopped being the active one */
  lastActiveAt: number
  /** monotonic counter bumped on every activation/deactivation or revive to guard async sleep checks */
  activationVersion?: number
  /** monotonic counter bumped whenever the tab's file path changes */
  docVersion?: number
  /** never put to sleep (tab context menu) */
  pinned?: boolean
  /** renderer destroyed to free memory; `view` is null until the tab is shown again */
  dormant?: boolean
  /** untouched newly created blank draft eligible for zero-cost background placeholder collapse */
  blankDraft?: BlankDraftSpec
  /** blank draft currently held as a ~1 KB placeholder (`view` is null, visibly normal in strip) */
  blankPlaceholder?: boolean
  prepared?: PreparedBlank
  /** short grace timer before collapsing a backgrounded untouched blank draft */
  blankCollapseTimer?: ReturnType<typeof setTimeout>
}

const HOME_ID = 'home'

/**
 * Owns every open tab (Home + docs + sheets) inside the shell's single
 * BrowserWindow. Docs/sheets tabs are WebContentsView children of that
 * window; only the active one is visible at a time. Home has no view of its
 * own — hiding every other tab reveals the shell window's own content.
 */
export class TabManager {
  private readonly tabs: TabRecord[] = [
    { id: HOME_ID, kind: 'home', view: null, title: 'Lerche', lastActiveAt: Date.now() },
  ]
  /** O(1) index from canonical file path to open/dormant non-present tabs for path lookup & dedupe */
  private readonly tabsByCanonicalKey = new Map<string, Set<TabRecord>>()
  private activeId: string = HOME_ID
  private nextId = 1
  /** tab whose page entered HTML fullscreen (e.g. slides slideshow) — its view covers the tab strip */
  private htmlFullScreenId: string | null = null
  /** webContents ids whose view must cover the tab strip without HTML fullscreen
   *  (slides show: the window snaps via simpleFullScreen and asks for the bleed
   *  over IPC, since requestFullscreen would animate the native transition) */
  private readonly bleedWcIds = new Set<number>()
  /** tabs mid unsaved-changes prompt, so a second close click doesn't stack dialogs */
  private readonly closingIds = new Set<string>()
  private closedListener: ((tab: { kind: TabKind; filePath: string }) => void) | null = null
  /** views whose HTML-fullscreen listeners are installed: a view that leaves
   *  for a detached window and docks back must not get a second pair */
  private readonly fullScreenTracked = new WeakSet<WebContentsView>()
  /** Sheets renderer mounted ahead of the next open: parsing its bundle and
   *  booting Univer is the bulk of a workbook's open time, and the shell hands
   *  the path over after mount anyway. */
  private spareSheetsView: WebContentsView | null = null
  private spareSheetsAttached = false
  private spareSheetsTimer: ReturnType<typeof setTimeout> | null = null
  private lastMemoryZone: MemoryZone = 'green'

  constructor(
    private readonly shellWindow: BrowserWindow,
    private readonly onChanged: () => void,
    private readonly applyMenuFor: (kind: TabKind) => void,
    /** localized placeholder title for a tab that has no file yet */
    private readonly untitledTitleFor?: (kind: TabKind) => string,
    /**
     * The live interface scale (lerche#1913). A getter rather than a value so a change
     * made from the View menu reaches the next layout without rebuilding this.
     */
    private readonly uiScale: () => number = () => 1,
  ) {
    // Layout once synchronously for macOS/Windows (bounds are already correct),
    // then once more on the next tick. On Linux/X11, `resize` fires before the
    // window manager applies the new size, so getContentBounds() is still the
    // pre-maximize size inside the handler and a follow-up layout is required.
    // See https://github.com/Suren-ViLL/Lerche/issues/15
    shellWindow.on('resize', () => {
      this.layout()
      setImmediate(() => this.layout())
    })
    // Windows fires `restore` when a minimized window comes back from the taskbar,
    // sometimes before the client bounds have settled — the same stale-geometry
    // race as Linux/X11 maximize (issue #15). Reconcile synchronously (the bounds
    // are usually already right) and once more on the next tick. Bounded: exactly
    // two layout passes per restore, no polling, no recurring timers.
    shellWindow.on('restore', () => {
      this.reconcileAfterWindowRestore()
      setImmediate(() => this.reconcileAfterWindowRestore())
    })
    shellWindow.on('closed', () => {
      // Electron leaves child WebContentsView renderers alive after the window closes.
      this.discardSpareSheetsView()
      if (this.batchTimer) clearTimeout(this.batchTimer)
      if (this.burstTimer) clearTimeout(this.burstTimer)
      for (const tab of this.tabs) {
        if (tab.blankCollapseTimer) {
          clearTimeout(tab.blankCollapseTimer)
          tab.blankCollapseTimer = undefined
        }
        tab.prepared?.discard()
        const view = tab.view
        tab.view = null
        if (view) destroyView(tab.kind, view)
      }
    })
  }

  private scheduleSpareSheetsView(delayMs: number): void {
    if (process.env.LERCHE_SPARE_VIEW !== '1' || process.env.LERCHE_NO_SPARE_VIEW || this.spareSheetsTimer || this.spareSheetsView) return
    if (this.tabs.find((t) => t.id === this.activeId)?.kind !== 'sheets') return
    this.spareSheetsTimer = setTimeout(() => {
      this.spareSheetsTimer = null
      if (this.spareSheetsView || this.shellWindow.isDestroyed()) return
      const active = this.tabs.find((t) => t.id === this.activeId)
      if (active?.kind !== 'sheets') return
      // Leave headroom for the active workbook and other live editors.
      if (this.tabs.filter(tab => tab.view).length >= 4 || freemem() < 1536 * 1024 * 1024) return
      const view = createSheetsView({ includeAiHandlers: false })
      // registering the session made the spare the menu-action target
      setActiveSheetsWebContents(active.view?.webContents ?? null)
      // A view attached while its first page is still loading takes the
      // window's keyboard focus when that page commits, hidden or not: the
      // spare cut off the IME composition being typed into the active sheet
      // and swallowed the keys after it. Attach it once the page has loaded;
      // a spare handed out before then is attached by openSheetsTab.
      view.webContents.once('did-finish-load', () => {
        if (this.spareSheetsView !== view || this.shellWindow.isDestroyed()) return
        this.shellWindow.contentView.addChildView(view)
        view.setVisible(false)
        // the window may be minimized or mid-restore when the spare attaches; a
        // degenerate rect would leave the spare zero-sized until its next layout
        const bounds = this.contentBounds()
        if (isSettledRect(bounds)) view.setBounds(bounds)
        this.spareSheetsAttached = true
      })
      view.webContents.once('render-process-gone', () => {
        if (this.spareSheetsView !== view) return
        this.spareSheetsView = null
        this.spareSheetsAttached = false
        view.webContents.close()
      })
      this.spareSheetsView = view
    }, delayMs)
  }

  /** the spare, if any, and whether it is already a child of the window */
  private takeSpareSheetsView(): { view: WebContentsView; attached: boolean } | null {
    const view = this.spareSheetsView
    const attached = this.spareSheetsAttached
    this.spareSheetsView = null
    this.spareSheetsAttached = false
    return view && !view.webContents.isDestroyed() ? { view, attached } : null
  }

  private discardSpareSheetsView(): void {
    if (this.spareSheetsTimer) clearTimeout(this.spareSheetsTimer)
    this.spareSheetsTimer = null
    const spare = this.takeSpareSheetsView()
    if (!spare) return
    if (spare.attached && !this.shellWindow.isDestroyed()) {
      this.shellWindow.contentView.removeChildView(spare.view)
    }
    destroyView('sheets', spare.view)
  }

  private untitled(kind: TabKind, fallback: string): string {
    return this.untitledTitleFor?.(kind) ?? fallback
  }

  private indexTabPath(tab: TabRecord): void {
    if (tab.present || !tab.canonicalKey) return
    let bucket = this.tabsByCanonicalKey.get(tab.canonicalKey)
    if (!bucket) {
      bucket = new Set()
      this.tabsByCanonicalKey.set(tab.canonicalKey, bucket)
    }
    bucket.add(tab)
  }

  private unindexTabPath(tab: TabRecord): void {
    if (!tab.canonicalKey) return
    const bucket = this.tabsByCanonicalKey.get(tab.canonicalKey)
    if (!bucket) return
    bucket.delete(tab)
    if (bucket.size === 0) this.tabsByCanonicalKey.delete(tab.canonicalKey)
  }

  private insertTab(tab: TabRecord, index?: number): void {
    if (index === undefined) this.tabs.push(tab)
    else this.tabs.splice(index, 0, tab)
    this.indexTabPath(tab)
  }

  private contentBounds(): Rectangle {
    const { width, height } = this.shellWindow.getContentBounds()
    if (this.htmlFullScreenId !== null && this.htmlFullScreenId === this.activeId) {
      return { x: 0, y: 0, width, height }
    }
    const active = this.tabs.find((t) => t.id === this.activeId)
    if (active?.view && this.bleedWcIds.has(active.view.webContents.id)) {
      return { x: 0, y: 0, width, height }
    }
    // The strip is `zoom`ed by the interface scale, so its rendered height
    // grows with it — positioning the view at the unscaled constant would paint
    // the document underneath a taller tab strip.
    const strip = tabStripHeight(this.uiScale())
    return { x: 0, y: strip, width, height: Math.max(0, height - strip) }
  }

  /** Grow/restore a tab view over the tab strip on request (slides show fullscreen) */
  setContentBleed(wc: WebContents, on: boolean): void {
    if (on) this.bleedWcIds.add(wc.id)
    else this.bleedWcIds.delete(wc.id)
    this.layout()
  }

  /**
   * When a tab's page enters HTML fullscreen (the slides slideshow calls requestFullscreen),
   * grow its view over the tab strip so nothing of the shell chrome shows;
   * restore the normal bounds on leave.
   */
  private trackHtmlFullScreen(view: WebContentsView): void {
    if (this.fullScreenTracked.has(view)) return
    this.fullScreenTracked.add(view)
    // resolved at event time: the same view gets a fresh id every time it docks
    const currentId = () => this.tabs.find((t) => t.view === view)?.id
    view.webContents.on('enter-html-full-screen', () => {
      const id = currentId()
      if (id === undefined) return
      this.htmlFullScreenId = id
      this.layout()
    })
    view.webContents.on('leave-html-full-screen', () => {
      const id = currentId()
      if (id !== undefined && this.htmlFullScreenId === id) this.htmlFullScreenId = null
      this.layout()
    })
  }

  /** re-fit the active tab's view after a window resize */
  layout(): void {
    // Deferred resize layouts can land after the shell window was closed.
    if (this.shellWindow.isDestroyed()) return
    const bounds = this.contentBounds()
    // A minimized or mid-restore window can report a degenerate client rect;
    // applying it would shrink the active view to nothing — the white screen
    // after a Windows taskbar restore. Keep the last good layout instead.
    if (!isSettledRect(bounds)) return
    const active = this.tabs.find((t) => t.id === this.activeId)
    if (active?.view) active.view.setBounds(bounds)
  }

  /**
   * Re-fit the active view after the native window returns from the taskbar.
   * Deliberately narrower than activateTab: no visibility toggles, no focus,
   * no menu, no onChanged — the active tab, its WebContentsView and every
   * other document stay exactly as they were.
   */
  reconcileAfterWindowRestore(): void {
    if (this.shellWindow.isDestroyed() || this.shellWindow.isMinimized()) return
    this.layout()
  }

  /** Whether any open or collapsed blank draft has already reserved `candidatePath` */
  hasBlankSuggestedPath(kind: TabKind, candidatePath: string): boolean {
    const wanted = normalizePathKey(candidatePath)
    if (!wanted) return false
    return this.tabs.some(
      (t) =>
        t.kind === kind &&
        t.blankDraft?.suggestedPath !== undefined &&
        normalizePathKey(t.blankDraft.suggestedPath) === wanted,
    )
  }

  /** files open in any tab, for the open-documents registry */
  openFilePaths(): string[] {
    return this.tabs.flatMap((t) => (t.filePath ? [t.filePath] : []))
  }

  list(): TabSummary[] {
    return this.tabs.map((t) => ({
      id: t.id,
      kind: t.kind,
      title: t.title,
      closable: t.id !== HOME_ID,
      active: t.id === this.activeId,
      ...(t.filePath ? { filePath: t.filePath } : {}),
      ...(t.dormant ? { dormant: true } : {}),
      ...(t.pinned ? { pinned: true } : {}),
    }))
  }

  /**
   * Documents an MCP agent may act on: every editor tab except Home (no file)
   * and chrome-free Present tabs (a live preview of another tab's document, so
   * acting on it would double-count that document).
   *
   * Dirtiness is resolved here per family because it is not uniform — five
   * families answer synchronously in the main process, docs has to ask its
   * renderer. Hence the async signature.
   */
  async openDocuments(): Promise<OpenDocumentTab[]> {
    const tabs = this.tabs.filter(
      (tab) => tab.kind !== 'home' && !tab.present && (tab.view || tab.dormant || tab.blankPlaceholder),
    )
    return Promise.all(
      tabs.map(async (tab) => ({
        id: tab.id,
        kind: tab.kind as DocumentTabKind,
        title: tab.title,
        ...(tab.filePath ? { filePath: tab.filePath } : {}),
        active: tab.id === this.activeId,
        dirty: await this.tabIsDirty(tab),
      })),
    )
  }

  /** unsaved-changes state of one tab, whichever family owns it */
  private async tabIsDirty(tab: TabRecord): Promise<boolean> {
    const wc = tab.view?.webContents
    if (!wc || wc.isDestroyed()) return false
    switch (tab.kind) {
      case 'sheets':
        return sheetsPendingEditCount(wc.id) > 0
      case 'pdf':
        return pdfIsDirty(wc.id)
      case 'markdown':
        return markdownIsDirty(wc.id)
      case 'html':
        return htmlIsDirty(wc.id)
      case 'whiteboard':
        return whiteboardIsDirty(wc.id)
      case 'slides':
        return slidesIsDirty(wc.id)
      case 'docs':
        return docsQueryDirty(wc)
      default:
        return false
    }
  }

  openHomeTab(): void {
    this.activateTab(HOME_ID)
  }

  /** The in-app user manual (issue #1520): a closable tab showing the shell
      renderer's help mode — the same bundle, branched on ?mode=help, so no
      second renderer build is needed. */
  openHelpTab(): string {
    // F1 again, or the Help menu while the manual is already open, focuses it
    // instead of stacking a second copy: the tab is closable (only Home is
    // not), so "press F1 again" is an ordinary thing to do
    const existing = this.tabs.find((t) => t.kind === 'help')
    if (existing) {
      this.activateTab(existing.id)
      return existing.id
    }
    const view = createHelpView()
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.tabs.push({
      id,
      kind: 'help',
      view,
      title: this.untitled('help', 'Lerche Help'),
      lastActiveAt: Date.now(),
    })
    this.activateTab(id)
    return id
  }

  openDocsTab(
    openPath?: string,
    options?: {
      newBlank?: boolean
      aiContent?: AiDocContent
      resultDoc?: ResultDoc
      afterTabId?: string
      blankDraft?: BlankDraftSpec
    },
  ): string {
    const view = createDocsView(openPath)
    const id = `t${this.nextId++}`
    if (options?.newBlank) markDocsNewBlank(view.webContents.id)
    if (options?.aiContent) queueDocsAiContent(view.webContents.id, options.aiContent)
    if (options?.resultDoc) queueDocsResultDoc(view.webContents.id, options.resultDoc)
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    const afterTabId = options?.afterTabId
    const targetIndex =
      afterTabId === undefined
        ? -1
        : this.tabs.findIndex((tab) => tab.kind === 'docs' && tab.id === afterTabId)
    const blankDraft =
      options?.blankDraft ??
      (!openPath && options?.newBlank && !options.aiContent && !options.resultDoc ? {} : undefined)
    this.insertTab(
      {
        id,
        lastActiveAt: Date.now(),
        kind: 'docs',
        view,
        title: openPath ? basename(openPath) : this.untitled('docs', 'Lerche Docs'),
        filePath: openPath,
        canonicalKey: canonicalPath(openPath),
        ...(blankDraft ? { blankDraft } : {}),
      },
      targetIndex < 0 ? undefined : targetIndex + 1,
    )
    this.activateTab(id)
    if (blankDraft) this.collapseBackgroundBlankDrafts(id)
    return id
  }

  private burstTimer?: ReturnType<typeof setTimeout>
  private lastNewSheet = 0
  private rapidSheets = 0

  // Only a sustained burst defers the engine. Single opens and explicit
  // selection always mount immediately. Every tab owns its own blank file.
  openFreshSheet(title: string, draft: BlankDraftSpec, prepared: PreparedBlank, path: string): void {
    const now = Date.now()
    this.rapidSheets = now - this.lastNewSheet < 650 ? this.rapidSheets + 1 : 1
    this.lastNewSheet = now
    if (this.rapidSheets < 3) {
      this.openSheetsTab(path, { title, blankDraft: draft })
      return
    }
    const id = `t${this.nextId++}`
    this.insertTab({ id, title, kind: 'sheets', view: null, blankPlaceholder: true,
      blankDraft: draft, prepared, lastActiveAt: now })
    this.activateTab(id, true)
    this.collapseBackgroundBlankDrafts(id)
    if (this.burstTimer) clearTimeout(this.burstTimer)
    this.burstTimer = setTimeout(() => {
      this.burstTimer = undefined
      if (this.activeId === id && this.tabs.some((t) => t.id === id && t.blankPlaceholder)) {
        this.activateTab(id)
      }
    }, 450)
  }

  openSheetsTab(
    openPath?: string,
    options?: { newBlank?: boolean; blankDraft?: BlankDraftSpec; title?: string },
  ): string {
    if (options?.newBlank) setSheetsNewBlank()
    const spare = this.takeSpareSheetsView()
    const view =
      spare?.view ??
      createSheetsView({ includeAiHandlers: false, openingWorkbook: Boolean(openPath) })
    // bind the path to this tab's webContents: a multi-select Open creates
    // several sheets tabs in one loop, so a single global path would be
    // overwritten before the earlier tabs consume it
    if (openPath) {
      queueWorkbookForView(view.webContents, openPath)
      if (spare) nudgeQueuedWorkbook(view.webContents)
    }
    const id = `t${this.nextId++}`
    if (!spare?.attached) {
      this.shellWindow.contentView.addChildView(view)
      view.setVisible(false)
    }
    this.trackHtmlFullScreen(view)
    const blankDraft = options?.blankDraft ?? (!openPath && options?.newBlank ? {} : undefined)
    this.insertTab({
      id,
      lastActiveAt: Date.now(),
      kind: 'sheets',
      view,
      title: options?.title ?? (openPath ? basename(openPath) : this.untitled('sheets', 'Sheets')),
      filePath: openPath,
      canonicalKey: canonicalPath(openPath),
      ...(blankDraft ? { blankDraft } : {}),
    })
    this.activateTab(id)
    if (blankDraft) this.collapseBackgroundBlankDrafts(id)
    return id
  }

  openSlidesTab(openPath?: string, options?: { blankDraft?: BlankDraftSpec }): string {
    const view = createSlidesView(openPath)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    const blankDraft = options?.blankDraft
    this.insertTab({
      id,
      lastActiveAt: Date.now(),
      kind: 'slides',
      view,
      title: openPath ? basename(openPath) : this.untitled('slides', 'Slides'),
      filePath: openPath,
      canonicalKey: canonicalPath(openPath),
      ...(blankDraft ? { blankDraft } : {}),
    })
    this.activateTab(id)
    if (blankDraft) this.collapseBackgroundBlankDrafts(id)
    return id
  }

  openPdfTab(
    openPath: string,
    options?: { title?: string; draft?: PdfDraftAttachment; blankDraft?: BlankDraftSpec },
  ): string {
    const view = createPdfView(openPath, options?.draft)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    const formalPath = options?.draft ? undefined : openPath
    const blankDraft = options?.blankDraft
    this.insertTab({
      id,
      kind: 'pdf',
      view,
      title: options?.title ?? basename(openPath),
      filePath: formalPath,
      canonicalKey: canonicalPath(formalPath),
      lastActiveAt: Date.now(),
      ...(blankDraft ? { blankDraft } : {}),
    })
    this.activateTab(id)
    if (blankDraft) this.collapseBackgroundBlankDrafts(id)
    return id
  }

  /**
   * Add a tab for `filePath` without showing it (Home's "Stay on Home when
   * opening a document", lerche#2990): it waits dormant, with no renderer,
   * and loads when it is first shown, the way a tab woken from sleep does.
   */
  addBackgroundTab(kind: TabKind, filePath: string): string {
    const id = `t${this.nextId++}`
    this.insertTab({
      id,
      kind,
      view: null,
      dormant: true,
      title: basename(filePath),
      filePath,
      canonicalKey: canonicalPath(filePath),
      lastActiveAt: Date.now(),
    })
    this.onChanged()
    return id
  }

  private batchTimer?: ReturnType<typeof setTimeout>
  private readonly batchQueue = new Set<string>()

  // Stage workbook startup across idle intervals instead of booting all
  // engines in a single turn. Selecting a pending tab bypasses this queue.
  stageWorkbook(id: string): void {
    this.batchQueue.add(id)
    if (this.batchTimer) return
    const pump = (): void => {
      this.batchTimer = undefined
      if (this.shellWindow.isDestroyed()) return
      if (freemem() < 1536 * 1024 * 1024) {
        this.batchQueue.clear()
        return
      }
      for (const next of this.batchQueue) {
        this.batchQueue.delete(next)
        const tab = this.tabs.find((t) => t.id === next)
        if (!tab?.dormant || this.closingIds.has(next)) continue
        try {
          this.reviveTab(tab)
          this.onChanged()
        } catch (err) {
          console.warn('[shell] deferred workbook failed to start', err)
        }
        break
      }
      if (this.batchQueue.size) this.batchTimer = setTimeout(pump, 800)
    }
    this.batchTimer = setTimeout(pump, 1250)
  }

  /** Home is the tab on screen */
  homeIsActive(): boolean {
    return this.activeId === HOME_ID
  }

  /** Remount the tab's renderer so it re-reads its file from disk (View > Reload). */
  reloadTab(id: string): void {
    const tab = this.tabs.find((t) => t.id === id)
    const wc = tab?.view?.webContents
    if (!wc || wc.isDestroyed()) return
    if (tab.kind === 'pdf') clearPdfDirty(wc.id)
    wc.reload()
  }

  openMarkdownTab(openPath?: string, options?: { blankDraft?: BlankDraftSpec }): string {
    const view = createMarkdownView(openPath)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    const blankDraft = options?.blankDraft
    this.insertTab({
      id,
      lastActiveAt: Date.now(),
      kind: 'markdown',
      view,
      title: openPath ? basename(openPath) : this.untitled('markdown', 'Markdown'),
      filePath: openPath,
      canonicalKey: canonicalPath(openPath),
      ...(blankDraft ? { blankDraft } : {}),
    })
    this.activateTab(id)
    if (blankDraft) this.collapseBackgroundBlankDrafts(id)
    return id
  }

  openWhiteboardTab(
    openPath?: string,
    folder?: string,
    options?: { blankDraft?: BlankDraftSpec },
  ): string {
    const view = createWhiteboardView(openPath, folder)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    const blankDraft = options?.blankDraft
    this.insertTab({
      id,
      lastActiveAt: Date.now(),
      kind: 'whiteboard',
      view,
      title: openPath ? fileTitle(openPath) : this.untitled('whiteboard', WHITEBOARD_NAME),
      filePath: openPath,
      canonicalKey: canonicalPath(openPath),
      ...(blankDraft ? { blankDraft: { ...blankDraft, folder } } : {}),
    })
    this.activateTab(id)
    if (blankDraft) this.collapseBackgroundBlankDrafts(id)
    return id
  }

  activeWhiteboardTab() {
    const tab = this.tabs.find((item) => item.id === this.activeId)
    return tab?.kind === 'whiteboard' && tab.view
      ? { id: tab.id, webContents: tab.view.webContents, filePath: tab.filePath }
      : undefined
  }

  findWhiteboardTabByPath(path: string): string | undefined {
    return this.findTabOfKindByPath('whiteboard', path)
  }

  dirtyWhiteboardTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs.flatMap((tab) =>
      tab.kind === 'whiteboard' && tab.view && whiteboardIsDirty(tab.view.webContents.id)
        ? [{ id: tab.id, webContents: tab.view.webContents }]
        : [],
    )
  }

  openHtmlTab(openPath?: string, options?: { blankDraft?: BlankDraftSpec }): string {
    const view = createHtmlView(openPath)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    const blankDraft = options?.blankDraft
    this.insertTab({
      id,
      lastActiveAt: Date.now(),
      kind: 'html',
      view,
      title: openPath ? basename(openPath) : this.untitled('html', 'HTML'),
      filePath: openPath,
      canonicalKey: canonicalPath(openPath),
      ...(blankDraft ? { blankDraft } : {}),
    })
    this.activateTab(id)
    if (blankDraft) this.collapseBackgroundBlankDrafts(id)
    return id
  }

  /** Present → New tab: a chrome-free html tab showing the owner tab's live preview */
  openHtmlPresentTab(owner: WebContents, title: string): string {
    const view = createHtmlPresentView(owner, title)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    this.tabs.push({
      id,
      lastActiveAt: Date.now(),
      kind: 'html',
      view,
      title: title || this.untitled('html', 'HTML'),
      present: true,
    })
    this.activateTab(id)
    return id
  }

  activateTab(id: string, deferBlank = false): void {
    const target = this.tabs.find((t) => t.id === id)
    if (!target) return
    if (target.blankCollapseTimer) {
      clearTimeout(target.blankCollapseTimer)
      target.blankCollapseTimer = undefined
    }
    if (target.blankPlaceholder && !deferBlank) this.reviveBlankTab(target)
    else if (target.dormant) this.reviveTab(target)
    const now = Date.now()
    const previous = this.tabs.find((t) => t.id === this.activeId)
    if (previous) {
      previous.lastActiveAt = now
      previous.activationVersion = (previous.activationVersion ?? 0) + 1
    }
    target.lastActiveAt = now
    target.activationVersion = (target.activationVersion ?? 0) + 1
    // New, restored and transferred views start hidden. Only the outgoing
    // and incoming views can change visibility, even in a long tab strip.
    if (previous?.view && previous !== target) {
      previous.view.setVisible(false)
      if (!previous.view.webContents.isDestroyed()) {
        previous.view.webContents.setBackgroundThrottling(true)
        previous.view.webContents.send?.(TAB_VISIBILITY_CHANNEL, false)
      }
      if (previous.blankDraft && !previous.blankPlaceholder) {
        this.scheduleBlankDraftCollapse(previous)
      }
    }
    if (target.view) {
      target.view.setVisible(true)
      if (!target.view.webContents.isDestroyed()) {
        target.view.webContents.setBackgroundThrottling(false)
        target.view.webContents.send?.(TAB_VISIBILITY_CHANNEL, true)
        target.view.webContents.send?.(TAB_MEMORY_PRESSURE_CHANNEL, 'normal' satisfies MemoryPressureLevel)
      }
    }
    const bounds = this.contentBounds()
    // a bring-forward while the window is minimized or mid-restore must not
    // zero-size the view being activated (same guard as layout())
    if (target.view && isSettledRect(bounds)) target.view.setBounds(bounds)
    this.activeId = id
    if (target.kind === 'sheets') this.scheduleSpareSheetsView(3000)
    else this.discardSpareSheetsView()
    this.refreshActiveTargets()
    this.focusActiveView()
    this.onChanged()
  }

  /** ⇧⌘] / Ctrl+Tab and back (tab-keys.ts): the next tab in strip order, wrapping round */
  activateAdjacentTab(step: 1 | -1): void {
    if (this.tabs.length < 2) return
    const index = this.tabs.findIndex((t) => t.id === this.activeId)
    const next = this.tabs[(index + step + this.tabs.length) % this.tabs.length]!
    this.activateTab(next.id)
  }

  /** Hand keyboard focus to the active tab's view. The click that opened or
   *  switched a tab lands on the chrome webContents (tab strip, Home list),
   *  and a WebContentsView made visible does not take focus on its own — so
   *  without this, typing after every open/switch keeps going to a hidden
   *  view. Home has no view of its own; the shell window's webContents is
   *  the focus target there. Skipped while the window is unfocused
   *  (background opens must not steal OS focus); the window's `focus`
   *  handler re-runs it. */
  focusActiveView(): void {
    if (this.shellWindow.isDestroyed() || !this.shellWindow.isFocused()) return
    const target = this.tabs.find((t) => t.id === this.activeId)
    if (!target) return
    if (target.view) target.view.webContents.focus()
    else this.shellWindow.webContents.focus()
  }

  /** Re-point the process-global active-editor targets and the app menu at this
   *  window's active tab. Called on every activation and on shell-window focus:
   *  a detached editor window ("Open in New Window") claims the same globals
   *  while it is focused. */
  refreshActiveTargets(): void {
    const target = this.tabs.find((t) => t.id === this.activeId)
    if (!target) return
    setActiveDocsResolver(() => {
      // the window's `closed` teardown nulls views while the docs tab stays active
      const wc = target.kind === 'docs' ? target.view?.webContents : undefined
      return wc && !wc.isDestroyed() ? wc : null
    })
    if (target.kind === 'sheets' && target.view) setActiveSheetsWebContents(target.view.webContents)
    if (target.kind === 'slides' && target.view) setActiveSlidesWebContents(target.view.webContents)
    this.applyMenuFor(target.present ? 'home' : target.kind)
  }

  /** move a tab to a new index in the strip; Home is pinned at index 0 */
  reorderTab(id: string, toIndex: number): void {
    if (id === HOME_ID) return
    const fromIndex = this.tabs.findIndex((t) => t.id === id)
    if (fromIndex < 0) return
    const clamped = Math.min(Math.max(Math.trunc(toIndex), 1), this.tabs.length - 1)
    if (clamped === fromIndex) return
    const [moved] = this.tabs.splice(fromIndex, 1)
    this.tabs.splice(clamped, 0, moved)
    this.onChanged()
  }

  /** kind, title and file of the document tab rendered by `webContentsId` (Home has no view) */
  describeWebContents(
    webContentsId: number,
  ): { kind: TabKind; title: string; filePath?: string } | null {
    const tab = this.tabs.find((t) => t.view?.webContents.id === webContentsId)
    if (!tab) return null
    return { kind: tab.kind, title: tab.title, ...(tab.filePath ? { filePath: tab.filePath } : {}) }
  }

  tabIdForWebContents(webContentsId: number): string | undefined {
    return this.tabs.find((t) => t.view?.webContents.id === webContentsId)?.id
  }

  /** a module opened a file inside an existing tab (⌘O / queued path) — sync title + dedupe path */
  setTabFileFor(webContentsId: number, filePath: string): void {
    const tab = this.tabs.find((t) => t.view?.webContents.id === webContentsId)
    if (!tab) return
    if (tab.blankCollapseTimer) {
      clearTimeout(tab.blankCollapseTimer)
      tab.blankCollapseTimer = undefined
    }
    tab.blankDraft = undefined
    tab.blankPlaceholder = false
    this.unindexTabPath(tab)
    tab.filePath = filePath
    tab.canonicalKey = canonicalPath(filePath)
    this.indexTabPath(tab)
    tab.docVersion = (tab.docVersion ?? 0) + 1
    tab.title = basename(filePath)
    this.onChanged()
  }

  /** an untitled document named itself before its first save (html: from the first AI request) */
  setTabTitleFor(webContentsId: number, title: string): void {
    const tab = this.tabs.find((t) => t.view?.webContents.id === webContentsId)
    if (!tab || tab.filePath || tab.title === title) return
    tab.title = title
    this.onChanged()
  }

  /** a file was renamed on disk (rename from the Home list) — sync any open tab's title/path;
   *  returns the affected views so callers can notify the embedded editors */
  renameTabFile(
    oldPath: string,
    newPath: string,
  ): Array<{ kind: TabKind; webContents: WebContents }> {
    const affected: Array<{ kind: TabKind; webContents: WebContents }> = []
    const wantedCanonical = canonicalPath(oldPath)
    const wantedFallback = normalizePathKey(oldPath)
    const nextCanonical = canonicalPath(newPath)
    const matched = new Set<TabRecord>()
    const indexed = wantedCanonical ? this.tabsByCanonicalKey.get(wantedCanonical) : undefined
    if (indexed) {
      for (const tab of indexed) matched.add(tab)
    }
    // Fallback check when oldPath was already renamed on disk and realpathSync differs from normalized path
    for (const tab of this.tabs) {
      if (!tab.filePath || matched.has(tab)) continue
      if (
        tab.filePath === oldPath ||
        (wantedCanonical !== undefined && tab.canonicalKey === wantedCanonical) ||
        (wantedFallback !== undefined && normalizePathKey(tab.filePath) === wantedFallback)
      ) {
        matched.add(tab)
      }
    }
    let renamed = 0
    for (const tab of matched) {
      this.unindexTabPath(tab)
      tab.filePath = newPath
      tab.canonicalKey = nextCanonical
      this.indexTabPath(tab)
      tab.docVersion = (tab.docVersion ?? 0) + 1
      tab.title = fileTitle(newPath)
      renamed++
      if (tab.view) affected.push({ kind: tab.kind, webContents: tab.view.webContents })
    }
    if (renamed > 0) this.onChanged()
    return affected
  }

  /** sheets tabs whose renderer reports unsaved journal edits (shell-close guard) */
  dirtySheetsTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter(
        (t) => t.kind === 'sheets' && t.view && sheetsPendingEditCount(t.view.webContents.id) > 0,
      )
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** pdf tabs whose renderer reports unsaved markups/form edits (shell-close guard) */
  dirtyPdfTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'pdf' && t.view && pdfIsDirty(t.view.webContents.id))
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** markdown tabs whose renderer reports unsaved edits (shell-close guard) */
  dirtyMarkdownTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'markdown' && t.view && markdownIsDirty(t.view.webContents.id))
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** html tabs whose renderer reports unsaved edits (shell-close guard) */
  dirtyHtmlTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'html' && t.view && htmlIsDirty(t.view.webContents.id))
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** slides tabs whose main-process session has unsaved edits (shell-close guard) */
  dirtySlidesTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'slides' && t.view && slidesIsDirty(t.view.webContents.id))
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** all live docs tabs — dirtiness lives renderer-side, caller queries async (shell-close guard) */
  docsTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'docs' && t.view)
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** all live slides tabs (MCP bridge resolves its new tab's webContents through this) */
  slidesTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'slides' && t.view)
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  latestLiveTab(kind: 'docs' | 'slides'): { id: string; webContents: WebContents } | undefined {
    const tab = mostRecentlyActive(this.tabs.filter((t) => t.kind === kind && t.view))
    return tab && { id: tab.id, webContents: tab.view!.webContents }
  }

  /** all live sheets tabs (MCP bridge resolves its new tab's webContents through this) */
  sheetsTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'sheets' && t.view)
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** closes whichever tab is currently active; no-op for Home (Cmd+W target) */
  closeActiveTab(): void {
    void this.closeTab(this.activeId)
  }

  async closeTab(id: string): Promise<void> {
    if (id === HOME_ID) return
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab || this.closingIds.has(id)) return
    let closeGuard =
      tab.view &&
      (tab.kind === 'sheets' && sheetsPendingEditCount(tab.view.webContents.id) > 0
        ? requestSheetsClose
        : tab.kind === 'pdf' && pdfIsDirty(tab.view.webContents.id)
          ? requestPdfClose
          : tab.kind === 'markdown' && markdownIsDirty(tab.view.webContents.id)
            ? requestMarkdownClose
            : tab.kind === 'html' && htmlIsDirty(tab.view.webContents.id)
              ? requestHtmlClose
              : tab.kind === 'slides' && slidesIsDirty(tab.view.webContents.id)
                ? requestSlidesClose
                : tab.kind === 'whiteboard' && whiteboardIsDirty(tab.view.webContents.id)
                  ? requestWhiteboardClose
                  : null)
    // docs dirty state lives in the renderer and needs an async query; skip the guard when clean (avoids a flash activation)
    if (!closeGuard && tab.kind === 'docs' && tab.view) {
      this.closingIds.add(id)
      try {
        if (await docsQueryDirty(tab.view.webContents)) closeGuard = requestDocsClose
      } finally {
        this.closingIds.delete(id)
      }
    }
    if (closeGuard && tab.view) {
      // Bring the tab into view so the save prompt has visible context.
      if (this.activeId !== id) this.activateTab(id)
      this.closingIds.add(id)
      try {
        if (!(await closeGuard(tab.view.webContents, this.shellWindow))) return
      } finally {
        this.closingIds.delete(id)
      }
    }
    this.removeTab(id)
  }

  /**
   * Close a tab with no save prompt. The caller must have already settled the
   * document's unsaved changes (the MCP close tool saves or discards first):
   * this is the plain removal step of `closeTab`, so a dialog never appears in
   * a flow the user did not start.
   * Returns false when there is no such tab (already closed) or one is mid-prompt.
   */
  closeTabWithoutPrompt(id: string): boolean {
    if (id === HOME_ID) return false
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab || this.closingIds.has(id)) return false
    this.removeTab(id)
    return true
  }

  /** the tab's renderer is gone: a close prompt in flight can never answer, so it does not hold the tab */
  closeDeadTab(id: string): boolean {
    if (id === HOME_ID || !this.tabs.some((t) => t.id === id)) return false
    this.removeTab(id)
    return true
  }

  /** detach + drop one tab and re-activate a neighbour (no guards, no prompts) */
  private removeTab(id: string): void {
    const idx = this.tabs.findIndex((t) => t.id === id)
    if (idx < 0) return
    if (this.htmlFullScreenId === id) this.htmlFullScreenId = null
    const [removed] = this.tabs.splice(idx, 1)
    removed.prepared?.discard()
    if (removed.blankCollapseTimer) {
      clearTimeout(removed.blankCollapseTimer)
      removed.blankCollapseTimer = undefined
    }
    this.unindexTabPath(removed)
    if (removed.filePath && !removed.present)
      this.closedListener?.({ kind: removed.kind, filePath: removed.filePath })
    if (this.activeId === id) {
      const fallback = this.tabs[idx - 1] ?? this.tabs[0]
      this.activateTab(fallback.id)
    } else {
      this.onChanged()
    }
    if (removed.view) {
      removed.view.setVisible(false)
      this.shellWindow.contentView.removeChildView(removed.view)
      destroyView(removed.kind, removed.view)
    }
  }

  /** a tab with an available renderer; crashed tabs belong to the recovery prompt */
  private isLive(tab: TabRecord): boolean {
    const wc = tab.view?.webContents
    return !!wc && !wc.isDestroyed() && !wc.isCrashed()
  }

  setPinned(id: string, pinned: boolean): void {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab || tab.kind === 'home') return
    tab.pinned = pinned
    this.onChanged()
  }

  /**
   * Destroy the renderer of a background tab and keep only what is needed to
   * reopen it: kind, path, title, position. Refuses the active tab, pinned
   * tabs, untitled documents, Present tabs, the manual, a tab mid-prompt or in
   * HTML fullscreen, and anything with unsaved changes. Resolves true when the
   * tab went to sleep.
   */
  async sleepTab(id: string, opts?: { overBudget?: boolean }): Promise<boolean> {
    const overBudget = opts?.overBudget === true
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab?.view || !this.canSleep(tab, overBudget)) return false
    const checkedView = tab.view
    const checkedActivationVersion = tab.activationVersion ?? 0
    const checkedDocVersion = tab.docVersion ?? 0
    const checkedFilePath = tab.filePath
    if (await this.tabIsDirty(tab)) return false
    // re-check: the dirty query yielded, and the user may have switched tabs or changed the file path
    if (
      tab.view !== checkedView ||
      (tab.activationVersion ?? 0) !== checkedActivationVersion ||
      (tab.docVersion ?? 0) !== checkedDocVersion ||
      tab.filePath !== checkedFilePath ||
      !this.tabs.includes(tab) ||
      !this.canSleep(tab, overBudget)
    )
      return false
    const view = tab.view
    tab.view = null
    tab.dormant = true
    view.setVisible(false)
    this.shellWindow.contentView.removeChildView(view)
    destroyView(tab.kind, view)
    this.onChanged()
    return true
  }

  private canSleep(tab: TabRecord, overBudget = false): boolean {
    return (
      tab.id !== this.activeId &&
      this.isLive(tab) &&
      !tab.pinned &&
      !tab.present &&
      !tab.view?.webContents.isCurrentlyAudible?.() &&
      !(
        !overBudget &&
        tab.kind === 'html' &&
        tab.view &&
        htmlHasInteraction?.(tab.view.webContents.id)
      ) &&
      !!tab.filePath &&
      tab.kind !== 'home' &&
      tab.kind !== 'help' &&
      !this.closingIds.has(tab.id) &&
      this.htmlFullScreenId !== tab.id
    )
  }

  /** rebuild a sleeping tab's view from its file, in place; the caller shows it */
  private reviveTab(tab: TabRecord): void {
    this.batchQueue.delete(tab.id)
    const view = createViewFor(tab.kind, tab.filePath)
    if (!view) return
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    // A staged sheet needs a meaningful first viewport even before selection.
    if (tab.kind === 'sheets') {
      const bounds = this.contentBounds()
      if (isSettledRect(bounds)) view.setBounds(bounds)
    }
    tab.view = view
    tab.dormant = false
    tab.lastActiveAt = Date.now()
    tab.activationVersion = (tab.activationVersion ?? 0) + 1
  }

  /**
   * Collapse an untouched newly created blank draft in the background into a
   * ~1 KB placeholder (`view = null`) so creating dozens of blank tabs never
   * multiplies renderer memory linearly. Returns true if collapsed.
   */
  async collapseBlankTab(id: string): Promise<boolean> {
    const tab = this.tabs.find((t) => t.id === id)
    if (
      !tab ||
      tab.id === this.activeId ||
      !tab.blankDraft ||
      tab.blankPlaceholder ||
      !this.isLive(tab) ||
      tab.pinned ||
      tab.present ||
      this.closingIds.has(tab.id) ||
      this.htmlFullScreenId === tab.id
    ) {
      return false
    }
    if (tab.blankCollapseTimer) {
      clearTimeout(tab.blankCollapseTimer)
      tab.blankCollapseTimer = undefined
    }
    const checkedView = tab.view
    const checkedActivationVersion = tab.activationVersion ?? 0
    const checkedDocVersion = tab.docVersion ?? 0
    const checkedFilePath = tab.filePath
    if (await this.tabIsDirty(tab)) {
      // User already typed/edited this draft — permanently promote out of blank-draft status.
      tab.blankDraft = undefined
      return false
    }
    // Prepare the replacement off the UI thread. Keep the original view if
    // preparation fails, the tab changed, or an edit arrived during the write.
    let prepared: PreparedBlank | undefined
    if (tab.blankDraft?.prepare) {
      try {
        prepared = await tab.blankDraft.prepare()
        if (await this.tabIsDirty(tab)) {
          prepared.discard()
          return false
        }
      } catch (err) {
        prepared?.discard()
        console.warn('[shell] keeping live draft after failed preparation', err)
        return false
      }
    }
    if (
      tab.view !== checkedView ||
      tab.id === this.activeId ||
      (tab.activationVersion ?? 0) !== checkedActivationVersion ||
      (tab.docVersion ?? 0) !== checkedDocVersion ||
      tab.filePath !== checkedFilePath ||
      !tab.blankDraft ||
      tab.blankPlaceholder ||
      !this.tabs.includes(tab) ||
      tab.pinned ||
      this.closingIds.has(tab.id)
    ) {
      prepared?.discard()
      return false
    }
    tab.prepared = prepared
    const view = tab.view!
    tab.view = null
    tab.blankPlaceholder = true
    if (tab.filePath) {
      this.unindexTabPath(tab)
      tab.filePath = undefined
      tab.canonicalKey = undefined
    }
    view.setVisible(false)
    this.shellWindow.contentView.removeChildView(view)
    destroyView(tab.kind, view)
    return true
  }

  private scheduleBlankDraftCollapse(tab: TabRecord): void {
    if (tab.blankCollapseTimer) clearTimeout(tab.blankCollapseTimer)
    const delayMs = envNumber('LERCHE_BLANK_COLLAPSE_MS') ?? BLANK_DRAFT_COLLAPSE_MS
    const timer = setTimeout(() => {
      tab.blankCollapseTimer = undefined
      void this.collapseBlankTab(tab.id)
    }, delayMs)
    timer.unref?.()
    tab.blankCollapseTimer = timer
  }

  /** Immediately collapse any other untouched background blank drafts (prevents O(N) spike on rapid New clicks). */
  private collapseBackgroundBlankDrafts(exceptId?: string): void {
    for (const tab of this.tabs) {
      if (
        tab.id !== exceptId &&
        tab.id !== this.activeId &&
        tab.blankDraft &&
        !tab.blankPlaceholder &&
        this.isLive(tab)
      ) {
        void this.collapseBlankTab(tab.id)
      }
    }
  }

  /** Rebuild an untouched blank placeholder tab in place when the user switches back to it. */
  private reviveBlankTab(tab: TabRecord): void {
    let view: WebContentsView | null = null
    let revivedPath: string | undefined
    if (tab.prepared) {
      try {
        const result = tab.prepared.revive()
        view = result.view
        revivedPath = result.filePath
        tab.prepared = undefined
      } catch (err) {
        console.warn('[shell] keeping blank placeholder for retry', err)
        return
      }
    } else if (tab.blankDraft?.revive) {
      const result = tab.blankDraft.revive()
      if (result) {
        view = result.view
        revivedPath = result.filePath
      }
    } else {
      view = createBlankViewFor(tab.kind, tab.blankDraft?.folder)
    }
    if (!view) return
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    tab.view = view
    tab.blankPlaceholder = false
    if (revivedPath) {
      this.unindexTabPath(tab)
      tab.filePath = revivedPath
      tab.canonicalKey = canonicalPath(revivedPath)
      this.indexTabPath(tab)
    }
    tab.lastActiveAt = Date.now()
    tab.activationVersion = (tab.activationVersion ?? 0) + 1
  }

  /** a sleeping or blank-placeholder tab asked for by its webContents (agents, CLI, menus) wakes in the background */
  private ensureLive(tab: TabRecord | undefined): TabRecord | undefined {
    if (tab?.blankPlaceholder) {
      this.reviveBlankTab(tab)
      this.onChanged()
    } else if (tab?.dormant) {
      this.reviveTab(tab)
      this.onChanged()
    }
    return tab
  }

  /**
   * One pass of the sleep policy: background tabs idle past `policy.idleMs`
   * sleep while more than `policy.maxLiveTabs` renderers are alive; over the
   * memory budget the oldest sleeps regardless. Returns the ids put to sleep.
   */
  async sleepIdleTabs(
    policy: SleepPolicy,
    now = Date.now(),
    overBudget = false,
  ): Promise<string[]> {
    const live = this.tabs.filter((t) => this.isLive(t))
    const longIdle = !overBudget && live.length <= policy.maxLiveTabs
    if (longIdle && (!policy.deepIdleMs || live.length <= 2)) return []
    // sleepTab checks for unsaved work and rechecks eligibility after IPC.
    // Stop querying background renderers as soon as enough clean tabs have slept.
    // HTML tabs are excluded from default 8-min deepIdleMs sleep to preserve live
    // webpage/DOM interaction state unless maxLiveTabs or memory pressure triggers.
    const candidates = sleepOrder(
      live.filter(
        (tab) =>
          this.canSleep(tab, overBudget) &&
          (!longIdle || (tab.kind !== 'html' && now - tab.lastActiveAt >= policy.deepIdleMs!)),
      ),
      policy,
      now,
      overBudget,
    )
    const slept: string[] = []
    let liveCount = live.length
    for (const tab of candidates) {
      if (overBudget || longIdle ? slept.length > 0 : liveCount <= policy.maxLiveTabs) break
      if (!overBudget && now - tab.lastActiveAt < policy.idleMs) continue
      if (await this.sleepTab(tab.id, { overBudget })) {
        slept.push(tab.id)
        liveCount -= 1
      }
    }
    return slept
  }

  private readonly lastCompaction = new Map<number, number>()
  private lastMainGc = 0

  private compactMainHeap(now: number): void {
    if (now - this.lastMainGc < 15_000) return
    const gc = (globalThis as { __lercheMainGc?: () => void }).__lercheMainGc
    if (typeof gc !== 'function') return
    this.lastMainGc = now
    try {
      gc()
    } catch {
      /* best-effort */
    }
  }

  private dispatchMemoryPressure(level: MemoryPressureLevel): void {
    // Views share a V8 isolate under process-per-site. Trim each view, but avoid
    // a series of stop-the-world collections in the user's foreground editor.
    const now = Date.now()
    if (level !== 'normal') this.compactMainHeap(now)
    for (const [pid, at] of this.lastCompaction) {
      if (now - at >= 30_000) this.lastCompaction.delete(pid)
    }
    const active = this.tabs.find((tab) => tab.id === this.activeId)?.view?.webContents
    const activePid = active && !active.isDestroyed() ? active.getOSProcessId?.() : undefined
    for (const tab of this.tabs) {
      if (tab.id === this.activeId || !this.isLive(tab) || !tab.view) continue
      const wc = tab.view.webContents
      if (level !== 'normal') wc.setBackgroundThrottling(true)
      const pid = wc.getOSProcessId?.() ?? 0
      const compact = level !== 'normal' && pid > 0 && !this.lastCompaction.has(pid) &&
        (pid !== activePid || level === 'critical')
      if (compact) this.lastCompaction.set(pid, now)
      wc.send?.(TAB_MEMORY_PRESSURE_CHANNEL, level, compact)
    }
  }

  /**
   * Run the dynamic Green / Yellow / Red memory regulator while `enabled()` holds:
   * - Untouched background blank drafts always collapse to ~1 KB placeholders.
   * - Green  (< 1.2 GiB WS & >= 30% free RAM): L1 light trim only, all content tabs stay live.
   * - Yellow (1.2-2.5 GiB WS or < 30% free RAM): L2 non-destructive deep trim & hidden GC, all live.
   * - Red    (> 2.5 GiB WS or > 30% RAM, or < 15% free RAM while app > 900 MiB): L3 critical trim
   *   and gradual snapshot-sleep of the single oldest clean saved background tab per sweep.
   */
  startSleepSweeper(enabled: () => boolean): () => void {
    const explicitPolicy = Boolean(
      process.env.LERCHE_TAB_SLEEP_MAX_LIVE || process.env.LERCHE_TAB_SLEEP_IDLE_MS,
    )
    const policy: SleepPolicy = {
      maxLiveTabs:
        envNumber('LERCHE_TAB_SLEEP_MAX_LIVE') ??
        defaultMaxLiveTabs(process.getSystemMemoryInfo().total * 1024),
      idleMs: envNumber('LERCHE_TAB_SLEEP_IDLE_MS') ?? DEFAULT_IDLE_MS,
      deepIdleMs: undefined,
    }
    let running = false
    const timer = setInterval(
      () => {
        if (running || this.shellWindow.isDestroyed() || !enabled()) return
        const now = Date.now()
        // 1. Always collapse any lingering untouched background blank drafts.
        const blankDelay = envNumber('LERCHE_BLANK_COLLAPSE_MS') ?? BLANK_DRAFT_COLLAPSE_MS
        const staleBlanks = this.tabs.filter(
          (t) =>
            t.id !== this.activeId &&
            t.blankDraft &&
            !t.blankPlaceholder &&
            this.isLive(t) &&
            now - t.lastActiveAt >= blankDelay,
        )
        const liveEditors = this.tabs.filter((t) => t.kind !== 'home' && this.isLive(t))
        if (staleBlanks.length === 0 && liveEditors.length <= 1) return

        running = true
        void (async () => {
          for (const b of staleBlanks) await this.collapseBlankTab(b.id)
          const remainingLive = this.tabs.filter((t) => t.kind !== 'home' && this.isLive(t))
          if (remainingLive.length <= 1) {
            this.lastMemoryZone = 'green'
            return
          }
          const zone = classifyMemoryZone(readMemorySnapshot())
          const level = pressureLevelForZone(zone)
          if (zone !== 'green' || this.lastMemoryZone !== 'green') {
            this.dispatchMemoryPressure(level)
          }
          this.lastMemoryZone = zone

          if (zone === 'red') {
            if (this.tabs.some((tab) => this.canSleep(tab, true))) {
              await this.sleepIdleTabs(policy, Date.now(), true)
            }
          } else if (explicitPolicy && this.tabs.some((tab) => this.canSleep(tab, false))) {
            await this.sleepIdleTabs(policy, Date.now(), false)
          }
        })()
          .catch(() => {
            // A renderer can disappear during the dirty check. Retry next sweep.
          })
          .finally(() => {
            running = false
          })
      },
      envNumber('LERCHE_TAB_SLEEP_SWEEP_MS') ?? REGULATOR_SWEEP_INTERVAL_MS,
    )
    timer.unref?.()
    return () => clearInterval(timer)
  }

  /** told when a tab with a file is closed (not detached), so it can be reopened */
  setClosedListener(listener: ((tab: { kind: TabKind; filePath: string }) => void) | null): void {
    this.closedListener = listener
  }

  /** Remove a tab from the strip WITHOUT destroying its WebContentsView and
   *  hand it to the caller ("Open in New Window" — the live document, unsaved
   *  edits included, moves into a detached editor window). Null while a close
   *  prompt is pending on the tab. */
  detachTab(id: string): DetachedTab | null {
    if (id === HOME_ID) return null
    const idx = this.tabs.findIndex((t) => t.id === id)
    const tab = idx >= 0 ? this.tabs[idx] : undefined
    if (!tab || tab.present || this.closingIds.has(id)) return null
    if (tab.blankCollapseTimer) {
      clearTimeout(tab.blankCollapseTimer)
      tab.blankCollapseTimer = undefined
    }
    if (tab.blankPlaceholder) this.reviveBlankTab(tab)
    if (!tab.view) return null
    this.tabs.splice(idx, 1)
    this.unindexTabPath(tab)
    if (this.htmlFullScreenId === id) this.htmlFullScreenId = null
    const view = tab.view
    view.setVisible(false)
    this.shellWindow.contentView.removeChildView(view)
    if (this.activeId === id) {
      const fallback = this.tabs[idx - 1] ?? this.tabs[0]
      this.activateTab(fallback.id)
    } else {
      this.onChanged()
    }
    return { view, kind: tab.kind, title: tab.title, filePath: tab.filePath }
  }

  /** Whether a tab can leave the strip for its own window (tear-off / Open in
   *  New Window): every document tab except a chrome-free Present tab. */
  canDetachTab(id: string): boolean {
    const tab = this.tabs.find((t) => t.id === id)
    return !!(tab?.view || tab?.blankPlaceholder) && !tab.present && !this.closingIds.has(id)
  }

  /**
   * The inverse of detachTab: a live view coming back from a detached window
   * (dock by dragging the window onto the strip, or a tear-off that returned
   * mid-gesture) becomes a tab again at `index` — Home stays pinned at 0, an
   * out-of-range or omitted index appends — and is activated. The document,
   * unsaved edits included, is untouched: only the view's parent changes.
   */
  attachTab(record: DetachedTab, index?: number): string {
    const id = `t${this.nextId++}`
    const { view } = record
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackHtmlFullScreen(view)
    const slot =
      index === undefined || !Number.isFinite(index)
        ? this.tabs.length
        : Math.min(Math.max(Math.trunc(index), 1), this.tabs.length)
    this.insertTab(
      {
        id,
        kind: record.kind,
        view,
        title: record.title,
        filePath: record.filePath,
        canonicalKey: canonicalPath(record.filePath),
        lastActiveAt: Date.now(),
      },
      slot,
    )
    this.activateTab(id)
    return id
  }

  /** the editor tab showing this file, whichever module owns it (O(1) lookup via canonical path index) */
  findTabByPath(
    path?: string,
  ): { id: string; kind: TabKind; webContents: WebContents } | undefined {
    const wanted = canonicalPath(path)
    if (wanted === undefined) return undefined
    const bucket = this.tabsByCanonicalKey.get(wanted)
    if (!bucket) return undefined
    let found: TabRecord | undefined
    for (const t of bucket) {
      if ((t.view || t.dormant) && t.filePath && !t.present) {
        found = t
        break
      }
    }
    const tab = this.ensureLive(found)
    return tab?.view ? { id: tab.id, kind: tab.kind, webContents: tab.view.webContents } : undefined
  }

  webContentsForTab(id: string): WebContents | undefined {
    return this.ensureLive(this.tabs.find((t) => t.id === id))?.view?.webContents
  }

  private findTabOfKindByPath(kind: TabKind, path?: string): string | undefined {
    const wanted = canonicalPath(path)
    if (wanted === undefined) return undefined
    const bucket = this.tabsByCanonicalKey.get(wanted)
    if (!bucket) return undefined
    for (const t of bucket) {
      if (t.kind === kind && (t.view || t.dormant) && t.filePath && !t.present) return t.id
    }
    return undefined
  }

  findDocsTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('docs', path)
  }

  findSheetsTab(): string | undefined {
    return this.tabs.find((t) => t.kind === 'sheets')?.id
  }

  findSheetsTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('sheets', path)
  }

  findSlidesTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('slides', path)
  }

  findPdfTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('pdf', path)
  }

  findMarkdownTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('markdown', path)
  }

  findHtmlTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('html', path)
  }

  /** the active tab's html view, if the active tab is html (html menu target) */
  activeHtmlTab(): { id: string; webContents: WebContents; filePath?: string } | undefined {
    const tab = this.tabs.find((t) => t.id === this.activeId)
    return tab?.kind === 'html' && tab.view && !tab.present
      ? { id: tab.id, webContents: tab.view.webContents, filePath: tab.filePath }
      : undefined
  }

  /** the active tab's markdown view, if the active tab is markdown (markdown menu target) */
  activeMarkdownTab(): { id: string; webContents: WebContents; filePath?: string } | undefined {
    const tab = this.tabs.find((t) => t.id === this.activeId)
    return tab?.kind === 'markdown' && tab.view
      ? { id: tab.id, webContents: tab.view.webContents, filePath: tab.filePath }
      : undefined
  }

  /** the active tab's pdf view, if the active tab is a pdf (pdf menu target) */
  activePdfTab(): { id: string; webContents: WebContents; filePath?: string } | undefined {
    const tab = this.tabs.find((t) => t.id === this.activeId)
    return tab?.kind === 'pdf' && tab.view
      ? { id: tab.id, webContents: tab.view.webContents, filePath: tab.filePath }
      : undefined
  }
}

/** the editor view for a tab rebuilt from its file (sleep/wake); null for kinds that cannot be */
function createViewFor(kind: TabKind, filePath: string | undefined): WebContentsView | null {
  if (!filePath) return null
  switch (kind) {
    case 'docs':
      return createDocsView(filePath)
    case 'sheets': {
      const view = createSheetsView({ includeAiHandlers: false, openingWorkbook: true })
      queueWorkbookForView(view.webContents, filePath)
      return view
    }
    case 'slides':
      return createSlidesView(filePath)
    case 'pdf':
      return createPdfView(filePath)
    case 'markdown':
      return createMarkdownView(filePath)
    case 'html':
      return createHtmlView(filePath)
    case 'whiteboard':
      return createWhiteboardView(filePath)
    default:
      return null
  }
}

/** Create a fresh untouched blank view when reviving a collapsed blank placeholder. */
function createBlankViewFor(kind: TabKind, folder?: string): WebContentsView | null {
  switch (kind) {
    case 'docs': {
      const view = createDocsView(undefined)
      markDocsNewBlank(view.webContents.id)
      return view
    }
    case 'sheets':
      return createSheetsView({ includeAiHandlers: false, openingWorkbook: false })
    case 'slides':
      return createSlidesView(undefined)
    case 'markdown':
      return createMarkdownView(undefined)
    case 'html':
      return createHtmlView(undefined)
    case 'whiteboard':
      return createWhiteboardView(undefined, folder)
    default:
      return null
  }
}

/** release a view's renderer; docs needs its main-process bookkeeping dropped first */
function destroyView(kind: TabKind, view: WebContentsView): void {
  if (view.webContents.isDestroyed()) return
  if (kind === 'docs') teardownDocsRenderer(view.webContents)
  view.webContents.close()
}

/** test hooks: the sweep is minutes-scale by design, too slow for an e2e run */
function envNumber(name: string): number | undefined {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function readMemorySnapshot(): MemorySnapshot {
  try {
    const usedKB = app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0)
    const totalKB = process.getSystemMemoryInfo().total
    return {
      appWorkingSetBytes: usedKB * 1024,
      freeSystemBytes: freemem(),
      totalSystemBytes: totalKB > 0 ? totalKB * 1024 : totalmem(),
    }
  } catch {
    return {
      appWorkingSetBytes: 0,
      freeSystemBytes: freemem(),
      totalSystemBytes: totalmem(),
    }
  }
}

function normalizePathKey(path: string | undefined): string | undefined {
  if (path === undefined) return undefined
  const normalized = resolve(path)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

export function canonicalPath(path: string | undefined): string | undefined {
  if (path === undefined) return undefined
  let normalized: string
  try {
    normalized = realpathSync.native(path)
  } catch {
    normalized = resolve(path)
  }
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/** The manual shares the shell's renderer bundle and preload: the view is just
    the shell renderer at ?mode=help. Dev serves it from the dev server, the
    packaged app from the `help` scheme root registered in shell main. */
function createHelpView(): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  view.webContents.setWindowOpenHandler(({ url }) => {
    const target = safeExternalUrl(url)
    if (target) void shell.openExternal(target)
    return { action: 'deny' }
  })
  void view.webContents.loadURL(
    rendererUrl(process.env.ELECTRON_RENDERER_URL, 'help', { mode: 'help' }),
  )
  return view
}
