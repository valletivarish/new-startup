'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { BriefcaseBusiness, Check, ChevronsUpDown, ConciergeBell, Headset, Handshake, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PRODUCTS, productHome, productOfPath, type ProductId } from '@/lib/products';
import { useMe } from '@/lib/use-me';
import { MENU } from './parts';

const ICON: Record<ProductId, LucideIcon> = {
  hrvoice: BriefcaseBusiness,
  customervoice: Headset,
  salesvoice: Handshake,
  receptionvoice: ConciergeBell,
};

function Tile({ id, muted }: { id: ProductId; muted?: boolean }) {
  const Icon = ICON[id];
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-input border border-border',
        muted ? 'bg-subtle text-text-3' : 'bg-canvas text-text',
      )}
    >
      <Icon strokeWidth={1.5} className="size-4" />
    </span>
  );
}

/** Which product you're in. Each product is its own area: HRVoice is Jobs, the rest have their own page. */
export function ProductSwitcher() {
  const pathname = usePathname() ?? '';
  const current = productOfPath(pathname);
  // Only the products this person was given; owners and administrators get them all.
  const allowed = useMe().data?.activeOrganization?.products;
  const mine = PRODUCTS.filter((p) => !allowed || allowed.includes(p.id));
  const ready = mine.filter((p) => p.ready);
  const soon = mine.filter((p) => !p.ready);
  const body = (p: (typeof PRODUCTS)[number]) => (
    <>
      <Tile id={p.id} muted={!p.ready} />
      <span className="min-w-0 flex-1">
        <span className={cn('block font-medium', !p.ready && 'text-text-3')}>{p.name}</span>
        <span className="block truncate text-caption text-text-3">{p.does}</span>
      </span>
    </>
  );
  const item = (p: (typeof PRODUCTS)[number]) =>
    p.ready ? (
      <Menu.Item key={p.id} asChild className={cn(MENU.item, 'min-h-14 py-2')}>
        <Link href={productHome(p)}>
          {body(p)}
          {p.id === current.id ? <Check aria-hidden strokeWidth={1.5} /> : null}
        </Link>
      </Menu.Item>
    ) : (
      // Not built yet: shown so people know it's coming, but it can't be opened.
      <Menu.Item key={p.id} disabled className={cn(MENU.item, 'min-h-14 py-2')}>
        {body(p)}
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-caption text-text-3">Coming soon</span>
      </Menu.Item>
    );
  if (mine.length < 2) {
    return (
      <span className="inline-flex h-10 shrink-0 items-center gap-2 text-label font-medium text-text">
        <Tile id={current.id} />
        {current.name}
      </span>
    );
  }
  return (
    <Menu.Root>
      <Menu.Trigger className="-ml-2 inline-flex h-10 shrink-0 items-center gap-2 rounded-input px-2 text-label font-medium text-text transition-colors hover:bg-subtle data-[state=open]:bg-subtle">
        <Tile id={current.id} />
        {current.name}
        <ChevronsUpDown aria-hidden strokeWidth={1.5} className="size-4 text-text-3" />
        <span className="sr-only">, switch product</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          aria-label="Products"
          className={cn(MENU.panel, 'w-[19rem] max-w-[calc(100vw-1.5rem)]')}
        >
          {ready.map(item)}
          {soon.length ? <Menu.Separator className={MENU.separator} /> : null}
          {soon.map(item)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
