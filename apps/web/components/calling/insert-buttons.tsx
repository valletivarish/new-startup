'use client';

import { Button } from '@/components/ui/button';

const BUILT_IN: Record<string, string> = { first_name: 'First name', company: 'Company' };
/** "order_number" is shown as "Order number". */
const labelOf = (key: string): string => BUILT_IN[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');

/**
 * The row of "Insert" buttons under a text box that can use a person's details. Pressing one puts the detail where the cursor is.
 * `keys` are the detail names the box may use; the full name is left out, the first name says it.
 */
export function InsertButtons({ id, value, onChange, keys, disabled }: { id: string; value: string; onChange: (next: string) => void; keys: readonly string[]; disabled?: boolean }) {
  const shown = keys.filter((k) => k !== 'name');
  function insert(key: string) {
    const box = document.getElementById(id) as HTMLTextAreaElement | HTMLInputElement | null;
    const at = box?.selectionStart ?? value.length;
    const end = box?.selectionEnd ?? at;
    const put = `{{${key}}}`;
    onChange(value.slice(0, at) + put + value.slice(end));
    window.setTimeout(() => {
      box?.focus();
      box?.setSelectionRange(at + put.length, at + put.length);
    }, 0);
  }
  return (
    <div role="group" aria-label="Insert a detail" className="flex flex-wrap items-center gap-2">
      <span className="text-meta text-text-3">Insert</span>
      {shown.map((k) => (
        <Button key={k} type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => insert(k)}>
          {labelOf(k)}
        </Button>
      ))}
    </div>
  );
}
