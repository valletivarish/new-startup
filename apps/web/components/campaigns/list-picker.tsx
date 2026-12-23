import Link from 'next/link';
import { Checkbox } from '@/components/ui/checkbox';
import { peopleWord } from './words';

/** A box of lists to tick, with how many people each holds. Link to Contacts when there are none. */
export function ListPicker({
  legend,
  hint,
  lists,
  loading,
  empty,
  chosen,
  disabled,
  onChange,
}: {
  legend: string;
  hint: string;
  lists: { id: string; name: string; count: number }[];
  loading: boolean;
  /** What to say instead of the Contacts link, for a role that cannot make lists. */
  empty?: string;
  chosen: string[];
  disabled: boolean;
  onChange: (id: string, on: boolean) => void;
}) {
  return (
    <fieldset className="m-0 grid gap-1 border-0 p-0" disabled={disabled}>
      <legend className="mb-1 text-label font-medium text-text">{legend}</legend>
      {lists.length === 0 ? (
        <p className="m-0 text-body text-text-2">{loading ? 'Loading your lists…' : empty ?? <>You have no lists yet. <Link href="/contacts">Make one in Contacts</Link>.</>}</p>
      ) : (
        <div className="max-h-56 overflow-y-auto rounded-input border border-border px-3 py-1">
          {lists.map((l) => (
            <Checkbox
              key={l.id}
              className="w-full"
              checked={chosen.includes(l.id)}
              onChange={(e) => onChange(l.id, e.target.checked)}
              label={
                <span>
                  {l.name} <span className="text-text-3">· {peopleWord(l.count)}</span>
                </span>
              }
            />
          ))}
        </div>
      )}
      <p className="m-0 text-meta text-text-3">{hint}</p>
    </fieldset>
  );
}
