// The groups more than one tab shows; App passes its state and handlers in `h`.
import { PdfGroup } from './group'
import { RbCaret } from './caret'
import { FL_STACK, FluentIcon } from './fluent-icon'
import { DocsGlyph, PdfGlyph } from './pdf-glyphs'
import { cssRgb } from '../DrawLayer'
import {
  EDGE_HIGHLIGHT_COLORS,
  EDGE_PEN_COLORS,
  HIGHLIGHT_WIDTHS,
  STROKE_WIDTHS,
} from '../draw-prefs'
import { hexToRgb, rgbToHex } from '../text-edit-preview'
import { platformShortcuts } from '@lerche/i18n'
import type { PdfRibbonHost } from './host'

/** The groups more than one tab shows (Highlight..., page / zoom, Search, Edit / Insert Text, View ▸ navigation). */
export function sharedGroups(h: PdfRibbonHost) {
  const {
    aiRegionMode,
    aiSidebarEnabled,
    applyMarkup,
    closeSearch,
    commitPageInput,
    drawColor,
    drawTool,
    drawWidth,
    editTextMode,
    fitModeRef,
    handTool,
    highlightColor,
    highlightColorOpen,
    highlightMode,
    highlightTextOnly,
    highlightWidth,
    highlightWrapRef,
    nightMode,
    openSearch,
    outline,
    pageCount,
    pageInput,
    penMenuOpen,
    penWrapRef,
    pendingTextInsert,
    readOnly,
    recomputeFit,
    scale,
    searchOpen,
    setAiRegionMode,
    setDrawColor,
    setDrawTool,
    setDrawWidth,
    setEditImageMode,
    setEditTextMode,
    setHandTool,
    setHighlightColor,
    setHighlightColorOpen,
    setHighlightMode,
    setHighlightTextOnly,
    setHighlightWidth,
    setImagePick,
    setPageInput,
    setPenMenuOpen,
    setPendingSign,
    setPendingStaticFill,
    setPendingTextInsert,
    setSidebar,
    setSignatureTarget,
    setSpread,
    setStaticText,
    setStaticTextDialog,
    setStaticTextPurpose,
    setTextDraft,
    setTextInsertEditId,
    sidebar,
    spread,
    status,
    t,
    toggleHighlightMode,
    toggleNightMode,
    zoomIn,
    zoomOut,
  } = h
  const clearNonDrawModes = () => {
    setEditTextMode(false)
    setTextDraft(null)
    setPendingTextInsert(null)
    setImagePick(null)
    setEditImageMode(false)
    setHandTool(false)
  }
  const hlHex = rgbToHex(highlightColor).toLowerCase()
  const penHex = rgbToHex(drawColor).toLowerCase()
  // ── shared ribbon groups (rendered on more than one tab) ──
  // mousedown preventDefault: the browser clears the text selection the instant the button is pressed, so applyMarkup would lose it
  const markupGroup = (
    <PdfGroup name="markup" onMouseDown={(e) => e.preventDefault()}>
      {/* Edge-style Highlighter split button: click arms highlighter mode; caret opens colors, thickness & text-only toggle */}
      <div
        ref={highlightWrapRef}
        className="rb-drop-wrap rb-split-wrap rb-big-split rb-highlight-split"
      >
        <button
          className={`rb-big rb-highlight-main${highlightMode ? ' active armed' : ''}`}
          disabled={readOnly}
          data-tip={highlightTextOnly ? '高亮笔（划选文字即高亮）' : '自由荧光笔（可涂抹任意区域）'}
          onClick={() => {
            setHighlightColorOpen(false)
            setPenMenuOpen(false)
            toggleHighlightMode()
          }}
        >
          <span className="rb-big-icon">
            <DocsGlyph name="highlight" accent={cssRgb(highlightColor)} />
          </span>
          <span>{t('highlight')}</span>
        </button>
        <button
          className={`rb-big-split-caret rb-highlight-caret${highlightColorOpen ? ' active' : ''}`}
          disabled={readOnly}
          aria-label={t('drawColor')}
          aria-haspopup="dialog"
          aria-expanded={highlightColorOpen}
          data-tip="高亮颜色与模式"
          onClick={() => {
            setPenMenuOpen(false)
            setHighlightColorOpen((open) => !open)
          }}
        >
          <RbCaret />
        </button>
        {highlightColorOpen && (
          <div className="rb-drop edge-tool-pop" role="dialog" aria-label="高亮设置">
            <div className="edge-pop-label">高亮颜色</div>
            <div className="edge-swatches">
              {EDGE_HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  className={`edge-swatch${hlHex === c.hex ? ' active' : ''}`}
                  style={{ background: c.hex }}
                  title={c.name}
                  onClick={() => {
                    setHighlightColor(c.rgb)
                    if (!highlightMode) toggleHighlightMode()
                  }}
                />
              ))}
              <label className="edge-swatch edge-swatch-custom" title="自定义颜色">
                <input
                  type="color"
                  value={hlHex}
                  onChange={(e) => {
                    setHighlightColor(hexToRgb(e.target.value))
                    if (!highlightMode) toggleHighlightMode()
                  }}
                />
              </label>
            </div>
            <label className="edge-toggle-row">
              <span>仅高亮文本</span>
              <input
                type="checkbox"
                checked={highlightTextOnly}
                onChange={(e) => setHighlightTextOnly(e.target.checked)}
              />
            </label>
            {!highlightTextOnly && (
              <>
                <div className="edge-pop-label">笔触粗细</div>
                <div className="edge-widths">
                  {HIGHLIGHT_WIDTHS.map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={`edge-width-btn${highlightWidth === w ? ' active' : ''}`}
                      title={`${w} pt`}
                      onClick={() => setHighlightWidth(w)}
                    >
                      <span
                        className="edge-width-dot"
                        style={{
                          width: Math.min(18, Math.max(6, Math.round(w * 0.6))),
                          height: Math.min(18, Math.max(6, Math.round(w * 0.6))),
                          background: cssRgb(highlightColor),
                        }}
                      />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
      {/* Edge-style Pen split button: draw freely with inline color & thickness popover */}
      <div ref={penWrapRef} className="rb-drop-wrap rb-split-wrap rb-big-split">
        <button
          className={`rb-big rb-highlight-main${drawTool === 'ink' ? ' active armed' : ''}`}
          disabled={readOnly}
          data-tip={t('drawInk')}
          onClick={() => {
            setPenMenuOpen(false)
            setHighlightColorOpen(false)
            clearNonDrawModes()
            setHighlightMode(false)
            setDrawTool((v) => (v === 'ink' ? null : 'ink'))
          }}
        >
          <span className="rb-big-icon">
            <DocsGlyph name="drawPen" accent={cssRgb(drawColor)} />
          </span>
          <span>{t('drawInk')}</span>
        </button>
        <button
          className={`rb-big-split-caret rb-highlight-caret${penMenuOpen ? ' active' : ''}`}
          disabled={readOnly}
          aria-label="画笔颜色与粗细"
          aria-haspopup="dialog"
          aria-expanded={penMenuOpen}
          data-tip="画笔颜色与粗细"
          onClick={() => {
            setHighlightColorOpen(false)
            setPenMenuOpen((open) => !open)
          }}
        >
          <RbCaret />
        </button>
        {penMenuOpen && (
          <div className="rb-drop edge-tool-pop" role="dialog" aria-label="画笔设置">
            <div className="edge-pop-label">画笔颜色</div>
            <div className="edge-swatches">
              {EDGE_PEN_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  className={`edge-swatch${penHex === c.hex ? ' active' : ''}`}
                  style={{ background: c.hex }}
                  title={c.name}
                  onClick={() => {
                    setDrawColor(c.rgb)
                    clearNonDrawModes()
                    setHighlightMode(false)
                    setDrawTool('ink')
                  }}
                />
              ))}
              <label className="edge-swatch edge-swatch-custom" title="自定义颜色">
                <input
                  type="color"
                  value={penHex}
                  onChange={(e) => {
                    setDrawColor(hexToRgb(e.target.value))
                    clearNonDrawModes()
                    setHighlightMode(false)
                    setDrawTool('ink')
                  }}
                />
              </label>
            </div>
            <div className="edge-pop-label">笔触粗细</div>
            <div className="edge-widths">
              {STROKE_WIDTHS.map((w) => (
                <button
                  key={w}
                  type="button"
                  className={`edge-width-btn${drawWidth === w ? ' active' : ''}`}
                  title={`${w} pt`}
                  onClick={() => setDrawWidth(w)}
                >
                  <span
                    className="edge-width-dot"
                    style={{
                      width: Math.min(14, Math.max(3, w + 2)),
                      height: Math.min(14, Math.max(3, w + 2)),
                      background: cssRgb(drawColor),
                    }}
                  />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {/* Edge-style Eraser: removes highlights, fluorescent strokes, and ink */}
      <button
        className={`rb-big${drawTool === 'eraser' ? ' active armed' : ''}`}
        disabled={readOnly}
        data-tip="橡皮擦（擦除高亮与笔迹）"
        onClick={() => {
          setHighlightColorOpen(false)
          setPenMenuOpen(false)
          clearNonDrawModes()
          setHighlightMode(false)
          setDrawTool((v) => (v === 'eraser' ? null : 'eraser'))
        }}
      >
        <span className="rb-big-icon">
          <DocsGlyph name="drawEraser" />
        </span>
        <span>{t('drawEraser')}</span>
      </button>
      <button
        data-fit-row
        className="rb-big"
        disabled={readOnly}
        data-tip={t('underline')}
        onClick={() => applyMarkup('underline')}
      >
        <span className="rb-big-icon">
          <DocsGlyph name="underline" />
        </span>
        <span>{t('underline')}</span>
      </button>
      <button
        data-fit-row
        className="rb-big"
        disabled={readOnly}
        data-tip={t('squiggly')}
        onClick={() => applyMarkup('squiggly')}
      >
        <span className="rb-big-icon">
          <PdfGlyph name="squiggly" />
        </span>
        <span>{t('squiggly')}</span>
      </button>
      <button
        data-fit-row
        className="rb-big"
        disabled={readOnly}
        data-tip={t('strikeout')}
        onClick={() => applyMarkup('strikeout')}
      >
        <span className="rb-big-icon">
          <DocsGlyph name="strike" />
        </span>
        <span>{t('strikeout')}</span>
      </button>
    </PdfGroup>
  )

  const pageZoomGroup = (
    <PdfGroup name="zoom" icon={<DocsGlyph name="viewPageWidth" />}>
      <div className="rb-col">
        <div className="rb-row">
          <input
            className="tb-page-input"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commitPageInput()}
            onBlur={commitPageInput}
          />
          <span className="tb-page-total">{t('pageOf', { total: pageCount })}</span>
        </div>
        <div className="rb-row">
          <button
            className="rb-icon"
            data-tip={t('zoomOut')}
            aria-label={t('zoomOut')}
            onClick={zoomOut}
          >
            <FluentIcon name="zoomOut" size={FL_STACK} />
          </button>
          <span className="tb-zoom">{Math.round(scale * 100)}%</span>
          <button
            className="rb-icon"
            data-tip={t('zoomIn')}
            aria-label={t('zoomIn')}
            onClick={zoomIn}
          >
            <FluentIcon name="zoomIn" size={FL_STACK} />
          </button>
        </div>
      </div>
      <button
        data-fit-row
        className="rb-big"
        onClick={() => {
          fitModeRef.current = 'width'
          recomputeFit()
        }}
      >
        <span className="rb-big-icon">
          <DocsGlyph name="viewPageWidth" />
        </span>
        <span>{t('fitWidth')}</span>
      </button>
      <button
        data-fit-row
        className="rb-big"
        onClick={() => {
          fitModeRef.current = 'page'
          recomputeFit()
        }}
      >
        <span className="rb-big-icon">
          <DocsGlyph name="viewOnePage" />
        </span>
        <span>{t('fitPage')}</span>
      </button>
    </PdfGroup>
  )

  const searchBtn = (
    <button
      className={`rb-big${searchOpen ? ' active' : ''}`}
      data-tip={`${t('search')} (${platformShortcuts('⌘F')})`}
      onClick={() => (searchOpen ? closeSearch() : openSearch())}
    >
      <span className="rb-big-icon">
        <PdfGlyph name="search" />
      </span>
      <span>{t('search')}</span>
    </button>
  )

  const editTextBtn = (
    <button
      className={`rb-big${editTextMode ? ' active armed' : ''}`}
      disabled={readOnly}
      data-tip={t('editTextHint')}
      onClick={() => {
        setTextDraft(null)
        setPendingTextInsert(null)
        setDrawTool(null)
        setPendingSign(null)
        setImagePick(null)
        setEditImageMode(false)
        setEditTextMode((v) => !v)
      }}
    >
      <span className="rb-big-icon">
        <PdfGlyph name="editText" />
      </span>
      <span>{t('editText')}</span>
    </button>
  )

  const insertTextBtn = (
    <button
      className={`rb-big${pendingTextInsert ? ' active armed' : ''}`}
      disabled={readOnly}
      data-tip={t('insertTextHint')}
      onClick={() => {
        if (pendingTextInsert) {
          setPendingTextInsert(null)
          return
        }
        setEditTextMode(false)
        setTextDraft(null)
        setDrawTool(null)
        setPendingSign(null)
        setSignatureTarget(null)
        setImagePick(null)
        setPendingStaticFill(null)
        setEditImageMode(false)
        setTextInsertEditId(null)
        setStaticTextPurpose('insert')
        setStaticText('')
        setStaticTextDialog(true)
      }}
    >
      <span className="rb-big-icon">
        <DocsGlyph name="textBox" />
      </span>
      <span>{t('insertText')}</span>
    </button>
  )

  const viewNavGroup = (
    <>
      <PdfGroup name="panels">
        <button
          className={`rb-big${sidebar === 'thumbs' ? ' active' : ''}`}
          onClick={() => setSidebar((v) => (v === 'thumbs' ? null : 'thumbs'))}
        >
          <span className="rb-big-icon">
            <PdfGlyph name="thumbs" />
          </span>
          <span>{t('thumbs')}</span>
        </button>
        <button
          className={`rb-big${sidebar === 'outline' ? ' active' : ''}`}
          disabled={!outline}
          onClick={() => setSidebar((v) => (v === 'outline' ? null : 'outline'))}
        >
          <span className="rb-big-icon">
            <PdfGlyph name="outline" />
          </span>
          <span>{t('outline')}</span>
        </button>
        <button
          data-fit-row
          className={`rb-big${sidebar === 'comments' ? ' active' : ''}`}
          onClick={() => setSidebar((v) => (v === 'comments' ? null : 'comments'))}
        >
          <span className="rb-big-icon">
            <DocsGlyph name="reviewShowComments" />
          </span>
          <span>{t('commentsPanel')}</span>
        </button>
        <button
          data-fit-row
          className={`rb-big${sidebar === 'compare' ? ' active' : ''}`}
          disabled={status !== 'ready'}
          onClick={() => setSidebar((v) => (v === 'compare' ? null : 'compare'))}
        >
          <span className="rb-big-icon">
            <DocsGlyph name="reviewCompare" />
          </span>
          <span>{t('compare')}</span>
        </button>
        <button
          data-fit-row
          className={`rb-big${sidebar === 'attachments' ? ' active' : ''}`}
          disabled={status !== 'ready'}
          onClick={() => setSidebar((v) => (v === 'attachments' ? null : 'attachments'))}
        >
          <span className="rb-big-icon">
            <PdfGlyph name="attachments" />
          </span>
          <span>{t('attachments')}</span>
        </button>
      </PdfGroup>
      <div className="ribbon-sep" />
      <PdfGroup name="view">
        {searchBtn}
        <button
          data-fit-row
          className={`rb-big${spread === 2 ? ' active' : ''}`}
          data-tip={spread === 2 ? t('singlePage') : t('twoPage')}
          onClick={() => setSpread((v) => (v === 1 ? 2 : 1))}
        >
          <span className="rb-big-icon">
            {spread === 2 ? <PdfGlyph name="singlePage" /> : <DocsGlyph name="viewMultiPage" />}
          </span>
          <span>{spread === 2 ? t('singlePage') : t('twoPage')}</span>
        </button>
        <button
          data-fit-row
          className={`rb-big${handTool ? ' active armed' : ''}`}
          data-tip={t('handTool')}
          aria-pressed={handTool}
          onClick={() => setHandTool((v) => !v)}
        >
          <span className="rb-big-icon">
            <PdfGlyph name="handTool" />
          </span>
          <span>{t('handTool')}</span>
        </button>
        {aiSidebarEnabled && (
          <button
            data-fit-row
            className={`rb-big${aiRegionMode ? ' active armed' : ''}`}
            data-tip={t('aiRegionToolTip')}
            aria-pressed={aiRegionMode}
            onClick={() => {
              setDrawTool(null)
              setAiRegionMode((v) => !v)
            }}
          >
            <span className="rb-big-icon">
              <PdfGlyph name="aiRegion" />
            </span>
            <span>{t('aiRegionTool')}</span>
          </button>
        )}
        <button
          data-fit-row
          className={`rb-big${nightMode ? ' active' : ''}`}
          data-tip={t('nightMode')}
          aria-pressed={nightMode}
          onClick={toggleNightMode}
        >
          <span className="rb-big-icon">
            <DocsGlyph name="viewDarkPage" />
          </span>
          <span>{t('nightMode')}</span>
        </button>
      </PdfGroup>
    </>
  )
  return { markupGroup, pageZoomGroup, searchBtn, editTextBtn, insertTextBtn, viewNavGroup }
}

export type SharedGroups = ReturnType<typeof sharedGroups>
