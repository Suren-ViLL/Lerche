import { LexerTreeBuilder } from '@univerjs/engine-formula'
import { describe, expect, it } from 'vitest'

import { signedSnapshotAsFormula, type SignedEntryDeps } from '../src/renderer/leading-sign-formula'
import { separatorsForLocale } from '../src/renderer/number-separators'

const deps: SignedEntryDeps = {
  lexer: new LexerTreeBuilder() as unknown as SignedEntryDeps['lexer'],
  isFunction: (name) => ['SUM', 'IF'].includes(name.toUpperCase()),
  isDefinedName: () => false,
}
function snapshot(text: string) {
  return { body: { dataStream: text + '\r\n', textRuns: [] } }
}

describe('math symbols in a cell or formula bar edit', () => {
  it.each([
    ['=A1×B1', '=A1*B1'],
    ['=A1÷B1', '=A1/B1'],
    ['=A1−B1', '=A1-B1'],
    ['=A1≥B1', '=A1>=B1'],
    ['=A1≤B1', '=A1<=B1'],
    ['=A1≠B1', '=A1<>B1'],
    ['＝Ａ１＋Ｂ１', '=A1+B1'],
    ['＝（Ａ１－Ｂ１）×２', '=(A1-B1)*2'],
    ['＝１２．５％×８０', '=12.5%*80'],
    ['＝＄Ａ＄１＊２／Ｂ１', '=$A$1*2/B1'],
    ['＝Ａ１＾２', '=A1^2'],
    ['＝ＳＵＭ（Ａ１：Ｂ１）÷２', '=SUM(A1:B1)/2'],
    ['＝ＩＦ（Ａ１≥１，"×÷＋"，"否"）', '=IF(A1>=1,"×÷＋","否")'],
    ['=IF(A1≤0,"a""×b","≥")', '=IF(A1<=0,"a""×b","≥")'],
    ["='成本×数量''Ａ'!Ａ１÷Ｂ１", "='成本×数量''Ａ'!A1/B1"],
    ['=Table1[[#Data],[净额×元]]÷2', '=Table1[[#Data],[净额×元]]/2'],
    ["=Table1[项']×数]×2", "=Table1[项']×数]*2"],
    ['=A1×B1&"＝ＷＨＡＴ？"', '=A1*B1&"＝ＷＨＡＴ？"'],
    ['+A1×B1', '=+A1*B1'],
    ['-SUM(A1:B1)÷2', '=-SUM(A1:B1)/2'],
  ])('%s → %s', (text, output) => {
    expect(signedSnapshotAsFormula(snapshot(text), deps).body.dataStream).toBe(output + '\r\n')
  })

  it.each([
    '=A1+B1',
    '=SUM(A1:B1)',
    '=IF(A1,"×","－")',
    '="×÷≤≥≠"',
    "='分类×汇总'!A1",
    '=表1[尺寸×件数]',
    '尺寸 12×3',
    '12×3',
    'Ａ１＋Ｂ１',
    "'=A1×B1",
    '＇＝１２×３',
    '−5',
    '－５％',
    '+ item ×',
    '+A1×',
    '＝',
    '=X1+Y2',
    'A1+B1',
  ])('leaves %s alone', (text) => {
    const original = snapshot(text)
    expect(signedSnapshotAsFormula(original, deps)).toBe(original)
  })

  it('keeps embedded drawings and the original document untouched', () => {
    const input = { ...snapshot('=A1×B1'), drawingsOrder: ['picture'] }
    expect(signedSnapshotAsFormula(input, deps)).toBe(input)
    const original = snapshot('＝Ａ１×Ｂ１')
    signedSnapshotAsFormula(original, deps)
    expect(original.body.dataStream).toBe('＝Ａ１×Ｂ１\r\n')
  })

  it('leaves localized decimals and separators for the existing locale hook', () => {
    const local = { ...deps, separators: separatorsForLocale('pt-BR') }
    expect(signedSnapshotAsFormula(snapshot('=SUM(A1;B1)×1,5'), local).body.dataStream).toBe(
      '=SUM(A1;B1)*1,5\r\n',
    )
  })
})
