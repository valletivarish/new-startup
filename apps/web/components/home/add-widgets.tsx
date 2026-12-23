import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Widget } from './custom-dashboard';

/** The widgets taken off the home board, each with an Add button, shown while customising. */
export function AddWidgets({
  removed,
  byId,
  onAdd,
}: {
  removed: string[];
  byId: Map<string, Widget>;
  onAdd: (id: string, title: string) => void;
}) {
  return (
    <>
      <h3 className="mb-0 mt-8 text-label font-semibold text-text">Add widgets</h3>
      {removed.length === 0 ? (
        <p className="mb-0 mt-1 text-meta text-text-3">Every widget is on your home.</p>
      ) : (
        <ul aria-label="Widgets you can add" className="m-0 mt-3 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {removed.map((id) => {
            const w = byId.get(id);
            if (!w) return null;
            return (
              <li key={id} className="flex min-w-0 items-start gap-3 rounded-card border border-dashed border-border p-4">
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-body font-medium text-text">{w.title}</p>
                  <p className="m-0 mt-1 text-meta text-text-3">{w.note}</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label={`Add ${w.title}`}
                  onClick={() => onAdd(id, w.title)}
                >
                  <Plus aria-hidden strokeWidth={1.5} />
                  Add
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
