'use client';

/** The events an endpoint can listen to, in groups with a plain line each. Used to add an endpoint and to change one. */

import { Checkbox } from '@/components/ui/checkbox';
import { EVENT_GROUPS, EVENT_INFO, EVENT_LABEL, type WebhookEvent } from '@/lib/developers';

export function EventPicker({
  value,
  onChange,
  canReadCalls,
  error,
}: {
  value: WebhookEvent[];
  onChange: (next: WebhookEvent[]) => void;
  /** Call events carry what was said: only people who may read transcripts can choose them. */
  canReadCalls: boolean;
  error?: string | null;
}) {
  return (
    <div className="grid gap-4">
      {EVENT_GROUPS.filter((g) => canReadCalls || !g.needsTranscripts).map((g) => (
        <fieldset key={g.label} className="m-0 grid gap-1 border-0 p-0">
          <legend className="mb-1 p-0 text-label font-semibold text-text">{g.label}</legend>
          {g.events.map((ev) => (
            <div key={ev}>
              <Checkbox
                label={
                  <span className="font-medium">
                    {EVENT_LABEL[ev]} <code className="font-mono text-[0.8125rem] font-normal text-text-3">{ev}</code>
                  </span>
                }
                checked={value.includes(ev)}
                aria-describedby={`event-${ev}`}
                onChange={(e) => onChange(e.target.checked ? [...value, ev] : value.filter((x) => x !== ev))}
              />
              <p id={`event-${ev}`} className="m-0 -mt-2 pb-1 pl-[1.75rem] text-meta text-text-3">
                {EVENT_INFO[ev]}
              </p>
            </div>
          ))}
        </fieldset>
      ))}
      {error ? (
        <p role="alert" className="m-0 text-meta text-status-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
