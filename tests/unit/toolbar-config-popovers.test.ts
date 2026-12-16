import { describe, expect, it } from 'vitest';
import { defaultView } from '@/shared/view-config';
import { isDefaultSort } from '@/ui/table/toolbar-config-popovers';

describe('toolbar-config-popovers', () => {
  it('detects when sort matches defaultView.sort', () => {
    expect(isDefaultSort(defaultView.sort)).toBe(true);
    expect(isDefaultSort([{ key: 'number', direction: 'asc' }])).toBe(true);
  });

  it('returns false when sort differs from defaultView.sort', () => {
    expect(isDefaultSort([])).toBe(false);
    expect(isDefaultSort([{ key: 'number', direction: 'desc' }])).toBe(false);
    expect(isDefaultSort([{ key: 'priority', direction: 'asc' }])).toBe(false);
    expect(
      isDefaultSort([
        { key: 'number', direction: 'asc' },
        { key: 'priority', direction: 'desc' },
      ]),
    ).toBe(false);
  });
});
