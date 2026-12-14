import { DatePicker } from '@/ui/date/date-picker';
import type { Iteration } from '@/server/work-items/types';

export type IterationFieldsProps = {
  iteration?: Iteration;
  iterationCount: number;
  disabled: boolean;
  labels: { name: string; start: string; end: string };
};

export function IterationFields({ iteration: i, iterationCount, disabled, labels }: IterationFieldsProps) {
  const prefix = i ? `iter-${i.id}` : 'iter-new';
  const startsOnId = `${prefix}-starts-on`;
  const endsOnId = `${prefix}-ends-on`;
  return (
    <>
      <label className="app-field min-w-[160px] flex-1">
        <span className="app-label">{labels.name}</span>
        <input className="app-input" name="name" defaultValue={i?.name} required maxLength={120} />
      </label>
      <div className="app-field w-full sm:w-[144px] sm:flex-none">
        <label htmlFor={startsOnId} className="app-label">
          {labels.start}
        </label>
        <DatePicker
          key={i ? `iter-${i.id}-starts-${i.startsOn}` : `iter-new-starts-${iterationCount}`}
          id={startsOnId}
          name="startsOn"
          defaultValue={i?.startsOn ?? ''}
          ariaLabel={labels.start}
          required
          disabled={disabled}
        />
      </div>
      <div className="app-field w-full sm:w-[144px] sm:flex-none">
        <label htmlFor={endsOnId} className="app-label">
          {labels.end}
        </label>
        <DatePicker
          key={i ? `iter-${i.id}-ends-${i.endsOn}` : `iter-new-ends-${iterationCount}`}
          id={endsOnId}
          name="endsOn"
          defaultValue={i?.endsOn ?? ''}
          ariaLabel={labels.end}
          required
          disabled={disabled}
        />
      </div>
    </>
  );
}
