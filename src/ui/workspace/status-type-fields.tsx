import { itemTypeSchema, type ItemType } from '@/server/contracts';
import { typeLabels } from '@/ui/table/config';

export function StatusTypeFields({
  types = itemTypeSchema.options,
  disabled = false,
}: {
  types?: readonly ItemType[];
  disabled?: boolean;
}) {
  return (
    <fieldset className="ws-status-types" disabled={disabled}>
      <legend>适用类型</legend>
      {itemTypeSchema.options.map((type) => (
        <label key={type}>
          <input type="checkbox" name="applicableTypes" value={type} defaultChecked={types.includes(type)} />
          {typeLabels[type]}
        </label>
      ))}
    </fieldset>
  );
}
