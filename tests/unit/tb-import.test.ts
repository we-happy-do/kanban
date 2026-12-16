import { describe, expect, it } from 'vitest';
import { parseCsv, stripFormulaGuard } from '../../src/server/tb/csv';
import { planImportOrder } from '../../src/server/tb/import-items';

describe('tb CSV parser and import topology planner', () => {
  it('parses_rfc4180_csv_with_bom_multiline_quotes_and_formula_guard_restoration', () => {
    const csv =
      '\uFEFF"标题","描述","预估人天"\r\n' +
      '"\'=SUM(A1)","第一行,带逗号\n""第二行""","2.5"\r\n' +
      '"\'hello\'","\'+123","1"\r\n';
    const rows = parseCsv(csv);
    expect(rows).toEqual([
      { 标题: '=SUM(A1)', 描述: '第一行,带逗号\n"第二行"', 预估人天: '2.5' },
      { 标题: "'hello'", 描述: '+123', 预估人天: '1' },
    ]);
    expect(stripFormulaGuard("'=1+1")).toBe('=1+1');
    expect(stripFormulaGuard("'+42")).toBe('+42');
    expect(stripFormulaGuard("'hello'")).toBe("'hello'");
  });

  it('orders_parent_ref_before_child_parentRef_regardless_of_input_order', () => {
    const res = planImportOrder([
      { rowNumber: 1, ref: 'child-1', parentRef: 'epic-1' },
      { rowNumber: 2, ref: 'epic-1' },
      { rowNumber: 3 },
    ]);
    expect(res.errors).toEqual([]);
    expect(res.ordered.map((r) => r.rowNumber)).toEqual([2, 1, 3]);
  });

  it('rejects_cycles_and_unknown_parentRef_with_structured_errors', () => {
    const cyclic = planImportOrder([
      { rowNumber: 1, ref: 'a', parentRef: 'b' },
      { rowNumber: 2, ref: 'b', parentRef: 'a' },
    ]);
    expect(cyclic.errors.length).toBeGreaterThan(0);
    expect(cyclic.errors.some((e) => e.field === 'parentRef')).toBe(true);

    const missing = planImportOrder([{ rowNumber: 1, ref: 'child', parentRef: 'ghost' }]);
    expect(missing.errors).toEqual([{ row: 1, field: 'parentRef', message: '找不到引用的 parentRef：ghost' }]);
  });

  it('preserves_topological_order_for_valid_rows_when_unrelated_row_has_bad_parentRef', () => {
    const res = planImportOrder([
      { rowNumber: 1, ref: 'bad', parentRef: 'ghost' },
      { rowNumber: 2, ref: 'child-1', parentRef: 'epic-1' },
      { rowNumber: 3, ref: 'epic-1' },
    ]);
    expect(res.errors).toEqual([{ row: 1, field: 'parentRef', message: '找不到引用的 parentRef：ghost' }]);
    expect(res.ordered.map((r) => r.rowNumber)).toEqual([3, 2]);
  });
});
