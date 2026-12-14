'use client';

import { itemTypeSchema, type ItemType } from '@/shared/contracts';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabelsT } from '@/ui/table/config';

export function StatusTypeFields({
  types = itemTypeSchema.options,
  disabled = false,
}: {
  types?: readonly ItemType[];
  disabled?: boolean;
}) {
  const { t } = useLocale();
  return (
    <fieldset className="ws-status-types" disabled={disabled}>
      <legend>{t('shl.wk.applicableTypes')}</legend>
      {itemTypeSchema.options.map((type) => (
        <label key={type}>
          <input type="checkbox" name="applicableTypes" value={type} defaultChecked={types.includes(type)} />
          {getTypeLabelsT(t)[type]}
        </label>
      ))}
    </fieldset>
  );
}
