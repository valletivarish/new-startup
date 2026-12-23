'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { toast } from 'sonner';
import { Check, ChevronDown } from 'lucide-react';
import { setMemberProducts } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { PRODUCTS } from '@/lib/products';
import { Checkbox } from '@/components/ui/checkbox';
import { MENU } from '@/components/layout/app-shell/parts';
import { teamKeys } from './access';

/** Owners and administrators see every product; nobody picks for them. */
export const SEES_ALL = ['owner', 'administrator'];
export const ALL_PRODUCTS_NOTE = 'Owners and administrators see every product.';

/** Only products that are ready can be given out; with one, there is nothing to choose and nothing to show. */
const READY = PRODUCTS.filter((p) => p.ready);
export const SEVERAL_PRODUCTS = READY.length > 1;

const names = (ids: readonly string[]) =>
  PRODUCTS.filter((p) => ids.includes(p.id)).map((p) => p.name).join(', ') || 'None';

/** The products an invited person will see: ticks, at least one. */
export function ProductChecks({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  if (!SEVERAL_PRODUCTS) return null;
  return (
    <fieldset className="m-0 grid gap-1 border-0 p-0">
      <legend className="mb-1 text-label font-medium text-text">Parts of HRVoice they can use</legend>
      {READY.map((p) => (
        <Checkbox
          key={p.id}
          label={p.name}
          checked={value.includes(p.id)}
          // The last tick stays: everyone needs at least one product.
          disabled={value.length === 1 && value.includes(p.id)}
          onChange={(e) => onChange(e.currentTarget.checked ? [...value, p.id] : value.filter((x) => x !== p.id))}
        />
      ))}
    </fieldset>
  );
}

/** A member's products in the team list; a menu of ticks for people who can change them. */
export function MemberProducts({
  membershipId,
  roleKey,
  products,
  canEdit,
  name,
}: {
  membershipId: string;
  roleKey: string;
  products: readonly string[];
  canEdit: boolean;
  name: string;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (SEES_ALL.includes(roleKey)) return <span className="text-text-2">All products</span>;
  if (!canEdit) return <span className="text-text">{names(products)}</span>;

  async function toggle(id: string) {
    const next = products.includes(id) ? products.filter((x) => x !== id) : [...products, id];
    if (next.length === 0 || busy) return;
    setBusy(true);
    try {
      await setMemberProducts(membershipId, next);
      await queryClient.invalidateQueries({ queryKey: teamKeys.members });
      toast.success(`${name} now sees ${names(next)}`);
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'change their products')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Products for ${name}`}
        className="inline-flex min-h-10 max-w-[15rem] items-center gap-1.5 rounded-input px-2 text-left text-text hover:bg-subtle"
      >
        <span className="truncate">{names(products)}</span>
        <ChevronDown aria-hidden strokeWidth={1.5} className="size-4 shrink-0 text-text-3" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} collisionPadding={12} className={MENU.panel}>
          {READY.map((p) => (
            <Menu.CheckboxItem
              key={p.id}
              checked={products.includes(p.id)}
              disabled={busy || (products.length === 1 && products.includes(p.id))}
              onSelect={(e) => {
                e.preventDefault();
                void toggle(p.id);
              }}
              className={MENU.item}
            >
              <span className="flex-1">{p.name}</span>
              <Menu.ItemIndicator>
                <Check aria-hidden strokeWidth={1.5} />
              </Menu.ItemIndicator>
            </Menu.CheckboxItem>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
