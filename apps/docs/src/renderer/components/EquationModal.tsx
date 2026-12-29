import { useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import {
  latexToOmml,
  mathTokensOf,
  ommlFragmentsOf,
  ommlToLatex,
  ommlToMathML,
  patchMathTokens,
} from '@lerche/docx-engine'
import { t, useI18n, type StringKey } from '../i18n/locale'
import { autoCaptionInserted } from '../editor/auto-caption'
import {
  equationBlockFromOmml,
  equationBlockJson,
  inlineEquationNodeFromOmml,
  inlineEquationNodeJson,
  keepMathParagraph,
} from '../editor/equation'
import { mathLimits } from '../editor/math-defaults'
import { equationAutoCorrect } from './equation-autocorrect'
import { useModalKeys } from './modal-keys'

/** Built-in equation library (the common preset set for the "Insert Equation" dropdown) */
export const BUILTIN_EQUATIONS: Array<{ name: string; nameKey: StringKey; latex: string }> = [
  { name: 'Area of Circle', nameKey: 'appEqCircleArea', latex: 'A = \\pi r^2' },
  {
    name: 'Binomial Theorem',
    nameKey: 'appEqBinomial',
    latex: '(x+a)^n = \\sum_{k=0}^{n} \\binom{n}{k} x^k a^{n-k}',
  },
  {
    name: 'Expansion of a Sum',
    nameKey: 'appEqSumExpansion',
    latex: '(1+x)^n = 1 + \\frac{nx}{1!} + \\frac{n(n-1)x^2}{2!} + \\cdots',
  },
  {
    name: 'Fourier Series',
    nameKey: 'appEqFourier',
    latex:
      'f(x) = a_0 + \\sum_{n=1}^{\\infty} \\left( a_n \\cos \\frac{n\\pi x}{L} + b_n \\sin \\frac{n\\pi x}{L} \\right)',
  },
  { name: 'Pythagorean Theorem', nameKey: 'appEqPythagorean', latex: 'a^2 + b^2 = c^2' },
  {
    name: 'Quadratic Formula',
    nameKey: 'appEqQuadratic',
    latex: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
  },
  {
    name: 'Taylor Expansion',
    nameKey: 'appEqTaylor',
    latex:
      'e^x = 1 + \\frac{x}{1!} + \\frac{x^2}{2!} + \\frac{x^3}{3!} + \\cdots, -\\infty < x < \\infty',
  },
  {
    name: 'Trig Identity',
    nameKey: 'appEqTrigIdentity',
    latex:
      '\\sin \\alpha \\pm \\sin \\beta = 2 \\sin \\frac{1}{2} (\\alpha \\pm \\beta) \\cos \\frac{1}{2} (\\alpha \\mp \\beta)',
  },
]

interface VisualPaletteItem {
  label: string
  latex: string
  /** Optional display text instead of MathML preview (for crisp single symbols) */
  glyph?: string
  /** Optional placeholder token to select after insertion for immediate typing */
  select?: string
  /** If true, renders in wider card style for multi-part templates */
  wide?: boolean
}

interface VisualPaletteCategory {
  id: string
  label: string
  compact?: boolean
  items: VisualPaletteItem[]
}

const VISUAL_CATEGORIES: VisualPaletteCategory[] = [
  {
    id: 'structures',
    label: '常用结构',
    items: [
      { label: '分式', latex: '\\frac{a}{b}', select: 'a' },
      { label: '上标', latex: 'x^{2}', select: '2' },
      { label: '下标', latex: 'x_{i}', select: 'i' },
      { label: '上下标', latex: 'x_{i}^{2}', select: 'i' },
      { label: '平方根', latex: '\\sqrt{x}', select: 'x' },
      { label: 'n 次根', latex: '\\sqrt[n]{x}', select: 'n' },
      { label: '绝对值', latex: '\\left| x \\right|', select: 'x' },
      { label: '圆括号', latex: '\\left( x \\right)', select: 'x' },
      { label: '方括号', latex: '\\left[ x \\right]', select: 'x' },
      { label: '花括号', latex: '\\left\\{ x \\right\\}', select: 'x' },
      { label: '均值/横线', latex: '\\bar{x}', select: 'x' },
      { label: '上划线', latex: '\\overline{AB}', select: 'AB' },
      { label: '矢量', latex: '\\vec{v}', select: 'v' },
      { label: '尖帽', latex: '\\hat{x}', select: 'x' },
    ],
  },
  {
    id: 'calculus',
    label: '微积分/求和',
    items: [
      { label: '求和', latex: '\\sum_{i=1}^{n} x_i', select: 'x_i' },
      { label: '连乘', latex: '\\prod_{i=1}^{n} x_i', select: 'x_i' },
      { label: '不定积分', latex: '\\int f(x)\\,dx', select: 'f(x)' },
      { label: '定积分', latex: '\\int_{a}^{b} f(x)\\,dx', select: 'a' },
      { label: '二重积分', latex: '\\iint_{D} f(x,y)\\,d\\sigma', select: 'D' },
      { label: '环路积分', latex: '\\oint_{L} f\\,ds', select: 'L' },
      { label: '极限', latex: '\\lim_{x \\to \\infty} f(x)', select: 'f(x)' },
      { label: '一阶导数', latex: '\\frac{dy}{dx}', select: 'y' },
      { label: '偏导数', latex: '\\frac{\\partial f}{\\partial x}', select: 'f' },
      { label: '二阶导数', latex: '\\frac{d^2 y}{dx^2}', select: 'y' },
    ],
  },
  {
    id: 'matrices',
    label: '矩阵/方程组',
    items: [
      {
        label: '2×2 矩阵',
        latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
        select: 'a',
        wide: true,
      },
      {
        label: '3×3 矩阵',
        latex: '\\begin{pmatrix} a & b & c \\\\ d & e & f \\\\ g & h & i \\end{pmatrix}',
        select: 'a',
        wide: true,
      },
      {
        label: '方括号矩阵',
        latex: '\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}',
        select: 'a',
        wide: true,
      },
      {
        label: '行列式',
        latex: '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}',
        select: 'a',
        wide: true,
      },
      {
        label: '分段函数/方程组',
        latex: '\\begin{cases} x + y = 1 \\\\ x - y = 0 \\end{cases}',
        select: 'x + y = 1',
        wide: true,
      },
      { label: '组合数', latex: '\\binom{n}{k}', select: 'n' },
    ],
  },
  {
    id: 'operators',
    label: '运算与关系',
    compact: true,
    items: [
      { label: '正负', glyph: '±', latex: '\\pm ' },
      { label: '负正', glyph: '∓', latex: '\\mp ' },
      { label: '乘号', glyph: '×', latex: '\\times ' },
      { label: '除号', glyph: '÷', latex: '\\div ' },
      { label: '点乘', glyph: '·', latex: '\\cdot ' },
      { label: '小于等于', glyph: '≤', latex: '\\le ' },
      { label: '大于等于', glyph: '≥', latex: '\\ge ' },
      { label: '不等于', glyph: '≠', latex: '\\ne ' },
      { label: '约等于', glyph: '≈', latex: '\\approx ' },
      { label: '恒等于', glyph: '≡', latex: '\\equiv ' },
      { label: '正比于', glyph: '∝', latex: '\\propto ' },
      { label: '无穷大', glyph: '∞', latex: '\\infty ' },
      { label: '偏微', glyph: '∂', latex: '\\partial ' },
      { label: '梯度', glyph: '∇', latex: '\\nabla ' },
      { label: '属于', glyph: '∈', latex: '\\in ' },
      { label: '不属于', glyph: '∉', latex: '\\notin ' },
      { label: '真子集', glyph: '⊂', latex: '\\subset ' },
      { label: '子集', glyph: '⊆', latex: '\\subseteq ' },
      { label: '并集', glyph: '∪', latex: '\\cup ' },
      { label: '交集', glyph: '∩', latex: '\\cap ' },
      { label: '空集', glyph: '∅', latex: '\\emptyset ' },
      { label: '任意', glyph: '∀', latex: '\\forall ' },
      { label: '存在', glyph: '∃', latex: '\\exists ' },
      { label: '右箭头', glyph: '→', latex: '\\to ' },
      { label: '推出', glyph: '⇒', latex: '\\Rightarrow ' },
      { label: '等价', glyph: '⇔', latex: '\\Leftrightarrow ' },
      { label: '度数', glyph: '°', latex: '^{\\circ}' },
      { label: '摄氏度', glyph: '℃', latex: '^{\\circ}\\text{C}' },
      { label: '省略号', glyph: '⋯', latex: '\\cdots ' },
      { label: '因为', glyph: '∵', latex: '\\because ' },
      { label: '所以', glyph: '∴', latex: '\\therefore ' },
      { label: '垂直', glyph: '⊥', latex: '\\perp ' },
    ],
  },
  {
    id: 'greek',
    label: '希腊字母',
    compact: true,
    items: [
      { label: 'alpha', glyph: 'α', latex: '\\alpha ' },
      { label: 'beta', glyph: 'β', latex: '\\beta ' },
      { label: 'gamma', glyph: 'γ', latex: '\\gamma ' },
      { label: 'delta', glyph: 'δ', latex: '\\delta ' },
      { label: 'epsilon', glyph: 'ε', latex: '\\varepsilon ' },
      { label: 'zeta', glyph: 'ζ', latex: '\\zeta ' },
      { label: 'eta', glyph: 'η', latex: '\\eta ' },
      { label: 'theta', glyph: 'θ', latex: '\\theta ' },
      { label: 'lambda', glyph: 'λ', latex: '\\lambda ' },
      { label: 'mu', glyph: 'μ', latex: '\\mu ' },
      { label: 'nu', glyph: 'ν', latex: '\\nu ' },
      { label: 'xi', glyph: 'ξ', latex: '\\xi ' },
      { label: 'pi', glyph: 'π', latex: '\\pi ' },
      { label: 'rho', glyph: 'ρ', latex: '\\rho ' },
      { label: 'sigma', glyph: 'σ', latex: '\\sigma ' },
      { label: 'tau', glyph: 'τ', latex: '\\tau ' },
      { label: 'phi', glyph: 'φ', latex: '\\varphi ' },
      { label: 'chi', glyph: 'χ', latex: '\\chi ' },
      { label: 'psi', glyph: 'ψ', latex: '\\psi ' },
      { label: 'omega', glyph: 'ω', latex: '\\omega ' },
      { label: 'Gamma', glyph: 'Γ', latex: '\\Gamma ' },
      { label: 'Delta', glyph: 'Δ', latex: '\\Delta ' },
      { label: 'Theta', glyph: 'Θ', latex: '\\Theta ' },
      { label: 'Lambda', glyph: 'Λ', latex: '\\Lambda ' },
      { label: 'Pi', glyph: 'Π', latex: '\\Pi ' },
      { label: 'Sigma', glyph: 'Σ', latex: '\\Sigma ' },
      { label: 'Phi', glyph: 'Φ', latex: '\\Phi ' },
      { label: 'Psi', glyph: 'Ψ', latex: '\\Psi ' },
      { label: 'Omega', glyph: 'Ω', latex: '\\Omega ' },
    ],
  },
  {
    id: 'stats',
    label: '函数与统计',
    items: [
      { label: '正弦', latex: '\\sin(x)', select: 'x' },
      { label: '余弦', latex: '\\cos(x)', select: 'x' },
      { label: '正切', latex: '\\tan(x)', select: 'x' },
      { label: '自然对数', latex: '\\ln(x)', select: 'x' },
      { label: '对数', latex: '\\log_{a}(x)', select: 'a' },
      { label: '指数', latex: 'e^{x}', select: 'x' },
      {
        label: '样本均值',
        latex: '\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i',
        wide: true,
      },
      {
        label: '样本标准差',
        latex: 's = \\sqrt{\\frac{1}{n-1}\\sum_{i=1}^{n}(x_i - \\bar{x})^2}',
        wide: true,
      },
      { label: '测量误差', latex: 'x = \\bar{x} \\pm \\Delta x', wide: true },
      { label: '正态分布', latex: 'X \\sim N(\\mu, \\sigma^2)', wide: true },
    ],
  },
]

/** Build an equation block from LaTeX and insert it (protected block, genXml goes through the save path) */
export function insertEquationFromLatex(editor: Editor, latex: string): void {
  const before = editor.state.doc
  editor.chain().focus().insertContent(equationBlockJson(latex)).run()
  autoCaptionInserted(editor, 'equation', before)
}

/** Insert an inline equation at the cursor that flows with the text */
export function insertInlineEquationFromLatex(editor: Editor, latex: string): void {
  editor.chain().focus().insertContent(inlineEquationNodeJson(latex)).run()
}

/** Equation re-edit target (inline = inline node; block = standalone protected equation block) */
export interface MathEditTarget {
  pos: number
  latex: string
  kind: 'inline' | 'block'
  /** true when the equation came from a MathType OLE embed (saving converts it to native OMML) */
  isMathType?: boolean
  /** Original math fragment(s), including structure outside the editable LaTeX subset. */
  omml?: string
}

/** MathML preview (returns null with an error message when the LaTeX is invalid) */
function previewOf(latex: string): { mathml: string; omml: string } | { error: string } | null {
  if (!latex.trim()) return null
  try {
    const omml = `<m:oMath>${latexToOmml(latex, mathLimits())}</m:oMath>`
    return previewOmmlOf(omml)
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

/** Preview the original structure, including edits to individual text leaves. */
function previewOmmlOf(omml: string): { mathml: string; omml: string } | { error: string } {
  const mathml = ommlToMathML(omml, mathLimits())
  return mathml ? { mathml, omml } : { error: t('appPreviewUnavailable') }
}

/** Insert Equation dialog: visual symbol/structure palette + live MathML preview + LaTeX editing */
export function EquationModal({
  editor,
  onClose,
  editTarget,
}: {
  editor: Editor
  onClose: () => void
  /** When provided, "re-edit equation" mode: update that node instead of inserting */
  editTarget?: MathEditTarget
}) {
  const { t } = useI18n()
  const modalKeys = useModalKeys(onClose)
  const source = editTarget?.omml
  const zones = useMemo(() => (source ? ommlFragmentsOf(source).length : 0), [source])
  const [draftOmml, setDraftOmml] = useState(source)
  const tokens = useMemo(() => {
    if (!source || !draftOmml) return []
    const keepLayout = /<m:(?:mPr|eqArr|box|borderBox|phant)(?=[\s/>])/.test(source)
    return !editTarget?.latex || keepLayout ? mathTokensOf(draftOmml) : []
  }, [source, draftOmml, editTarget?.latex])
  const [rewriting, setRewriting] = useState(false)
  const editText = !rewriting && zones > 1
  const [latex, setLatex] = useState(editTarget?.latex ?? '')
  const [inline, setInline] = useState(editTarget?.kind === 'inline')
  const [activeTab, setActiveTab] = useState<string>(VISUAL_CATEGORIES[0].id)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const draftLatex = useMemo(
    () => (source === draftOmml ? editTarget?.latex : draftOmml && ommlToLatex(draftOmml)) ?? '',
    [source, draftOmml, editTarget?.latex],
  )
  const keptOmml =
    editText || (latex === draftLatex && (!rewriting || latex)) ? draftOmml : undefined
  const preview = useMemo(
    () => (keptOmml ? previewOmmlOf(keptOmml) : previewOf(latex)),
    [keptOmml, latex],
  )
  const canInsert = preview !== null && 'mathml' in preview
  const changedLatex = rewriting && latex !== draftLatex
  const switchMode = () => {
    if (changedLatex && canInsert) setDraftOmml(preview.omml)
    if (!rewriting) setLatex(draftLatex)
    setRewriting(!rewriting)
  }

  const activeCategory = useMemo(
    () => VISUAL_CATEGORIES.find((c) => c.id === activeTab) ?? VISUAL_CATEGORIES[0],
    [activeTab],
  )

  /** Insert a visual palette item at the current cursor (or replace selected placeholder) */
  const insertSnippet = (item: VisualPaletteItem) => {
    const el = inputRef.current
    const start = el?.selectionStart ?? latex.length
    const end = el?.selectionEnd ?? latex.length
    const selected = latex.slice(start, end)
    let snippet = item.latex
    let selectStart = start + snippet.length
    let selectEnd = selectStart

    if (selected && item.select && snippet.includes(item.select)) {
      snippet = snippet.replace(item.select, selected)
      selectStart = start + snippet.length
      selectEnd = selectStart
    } else if (item.select) {
      const idx = snippet.indexOf(item.select)
      if (idx >= 0) {
        selectStart = start + idx
        selectEnd = selectStart + item.select.length
      }
    }

    const next = latex.slice(0, start) + snippet + latex.slice(end)
    setLatex(next)
    requestAnimationFrame(() => {
      if (!inputRef.current) return
      inputRef.current.focus()
      inputRef.current.setSelectionRange(selectStart, selectEnd)
    })
  }

  const insert = () => {
    if (!canInsert || !editor.isEditable) return
    if (editTarget) {
      const node = editor.state.doc.nodeAt(editTarget.pos)
      if (keptOmml === source && source && !editTarget.isMathType) {
        onClose()
        return
      }
      if (editTarget.kind === 'inline' && node?.type.name === 'docInlineMath') {
        const display = Boolean(node.attrs.display)
        const next = keptOmml
          ? inlineEquationNodeFromOmml(keptOmml, ommlToLatex(keptOmml), display)
          : inlineEquationNodeJson(latex, display)
        const tr = editor.state.tr.setNodeMarkup(editTarget.pos, undefined, {
          ...next.attrs,
          omml: keepMathParagraph(String(node.attrs.omml ?? ''), String(next.attrs?.omml ?? '')),
          sizeHalfPoints: node.attrs.sizeHalfPoints ?? null,
        })
        editor.view.dispatch(tr)
      } else if (editTarget.kind === 'block' && node?.type.name === 'docProtected') {
        if (source && !editTarget.isMathType) {
          const omml = preview.omml
          const original = node.attrs.formulaDisplay
          const formulaDisplay = {
            ...original,
            tokens: mathTokensOf(omml),
            omml,
            mathml: original.mathml ? preview.mathml : undefined,
            latex: ommlToLatex(omml) ?? undefined,
          }
          const xml = node.attrs.genXml as string | null
          const genXml =
            xml && (zones > 1 ? patchMathTokens(xml, tokens) : xml.replace(source, () => omml))
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(editTarget.pos, undefined, {
              ...node.attrs,
              formulaDisplay,
              genXml,
              previewText: formulaDisplay.tokens.join(''),
            }),
          )
          onClose()
          return
        }
        const nextJson = keptOmml
          ? equationBlockFromOmml(keptOmml, ommlToLatex(keptOmml))
          : equationBlockJson(latex)
        const next = editor.schema.nodeFromJSON(nextJson)
        editor.view.dispatch(
          editor.state.tr.replaceWith(editTarget.pos, editTarget.pos + node.nodeSize, next),
        )
      }
    } else if (inline) {
      insertInlineEquationFromLatex(editor, latex)
    } else {
      insertEquationFromLatex(editor, latex)
    }
    onClose()
  }

  return (
    <div
      className="modal-backdrop"
      ref={modalKeys.ref}
      onKeyDown={modalKeys.onKeyDown}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal equation-modal">
        <h2>{t(editTarget ? 'editorEquation' : 'appInsertEquation')}</h2>
        {editTarget?.isMathType && (
          <div className="equation-mathtype-note">{t('appMathTypeConvertNote')}</div>
        )}
        <div className="equation-preview">
          {preview === null && (
            <span className="equation-preview-hint">点击下方符号或结构即可可视化拼接公式</span>
          )}
          {preview !== null && 'error' in preview && (
            <span className="equation-preview-error">{preview.error}</span>
          )}
          {preview !== null && 'mathml' in preview && (
            <span dangerouslySetInnerHTML={{ __html: preview.mathml }} />
          )}
        </div>
        {editText && tokens.length > 0 && (
          <fieldset className="equation-tokens">
            <legend>{t('ribbonGroupText')}</legend>
            {tokens.map((value, index) => (
              <input
                key={index}
                aria-label={`${t('ribbonGroupText')} ${index + 1}`}
                value={value}
                onChange={(e) =>
                  setDraftOmml(
                    patchMathTokens(
                      draftOmml!,
                      tokens.map((token, i) => (i === index ? e.target.value : token)),
                    ),
                  )
                }
              />
            ))}
          </fieldset>
        )}
        {tokens.length > 0 && zones === 1 && (
          <button
            type="button"
            className="btn-ghost"
            aria-pressed={rewriting}
            disabled={changedLatex && (!canInsert || mathTokensOf(preview.omml).length === 0)}
            onClick={switchMode}
          >
            {rewriting ? t('ribbonGroupText') : t('editorEditFormulaLatex')}
          </button>
        )}
        {!editText && (
          <>
            <div className="equation-palette">
              <div className="equation-palette-tabs" role="tablist">
                {VISUAL_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={activeCategory.id === cat.id}
                    className={`equation-palette-tab${activeCategory.id === cat.id ? ' active' : ''}`}
                    onClick={() => setActiveTab(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div
                className={`equation-palette-grid${activeCategory.compact ? ' is-compact' : ''}`}
              >
                {activeCategory.items.map((item) => {
                  const rendered = item.glyph ? null : previewOf(item.latex)
                  return (
                    <button
                      key={`${activeCategory.id}-${item.label}`}
                      type="button"
                      className={`equation-palette-btn${item.wide ? ' is-wide' : ''}`}
                      title={item.label}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertSnippet(item)}
                    >
                      {item.glyph ? (
                        <span className="equation-palette-glyph">{item.glyph}</span>
                      ) : rendered && 'mathml' in rendered ? (
                        <span
                          className="equation-palette-math"
                          dangerouslySetInnerHTML={{ __html: rendered.mathml }}
                        />
                      ) : (
                        <span className="equation-palette-glyph">{item.label}</span>
                      )}
                      {!activeCategory.compact && (
                        <span className="equation-palette-caption">{item.label}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="equation-input-row">
              <input
                ref={inputRef}
                className="equation-code-input"
                value={latex}
                onChange={(e) => setLatex(equationAutoCorrect(latex, e.target.value))}
                placeholder="可直接修改字母/数字，或点击上方可视化面板插入结构"
                onKeyDown={(e) => e.key === 'Enter' && insert()}
                autoFocus
              />
              {latex && (
                <button
                  type="button"
                  className="btn-ghost equation-clear-btn"
                  onClick={() => {
                    setLatex('')
                    inputRef.current?.focus()
                  }}
                >
                  清空
                </button>
              )}
            </div>
          </>
        )}
        {!editTarget && (
          <label className="equation-inline-toggle">
            <input type="checkbox" checked={inline} onChange={(e) => setInline(e.target.checked)} />
            {t('appInlineEquationToggle')}
          </label>
        )}
        <div className="modal-actions">
          <button className="btn-ghost" onClick={onClose}>
            {t('appCancel')}
          </button>
          <button className="btn-primary" disabled={!canInsert} onClick={insert}>
            {editTarget?.isMathType
              ? t('appMathTypeConvertAction')
              : editTarget
                ? t('appUpdate')
                : t('appInsert')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Built-in equation gallery (ribbon Equation ▾ dropdown), with MathML thumbnail previews */
export function EquationGallery({
  editor,
  onPick,
  onCustom,
}: {
  editor: Editor
  onPick: () => void
  onCustom: () => void
}) {
  const { t } = useI18n()
  return (
    <div data-rb-panel="" className="equation-gallery">
      <button className="equation-gallery-custom is-top" onClick={onCustom}>
        ＋ {t('appInsertNewEquation')}（可视化编辑器）
      </button>
      {BUILTIN_EQUATIONS.map((eq) => {
        const preview = previewOf(eq.latex)
        return (
          <button
            key={eq.nameKey}
            className="equation-gallery-item"
            data-tip={t(eq.nameKey)}
            onClick={() => {
              insertEquationFromLatex(editor, eq.latex)
              onPick()
            }}
          >
            <span className="equation-gallery-name">{t(eq.nameKey)}</span>
            {preview !== null && 'mathml' in preview && (
              <span
                className="equation-gallery-preview"
                dangerouslySetInnerHTML={{ __html: preview.mathml }}
              />
            )}
          </button>
        )
      })}
    </div>
  )
}
