'use client';

import { Fragment, lazy, Suspense, useMemo, useState, type ComponentType } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, UserPlus } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { MENU } from '../../components/layout/app-shell/parts';
import type { PanelProps, SourceCtx } from './contract';
import { menuSources, sourcePanels } from './registry';

/** The options, one per source, each with its one-line description. Used inside an open menu. */
export function SourceOptions({ ctx, onPick }: { ctx: SourceCtx; onPick: (id: string) => void }) {
  const options = menuSources(ctx);
  return (
    <>
      {options.map(({ manifest, state }, i) => (
        <Fragment key={manifest.id}>
          {i > 0 && options[i - 1]!.manifest.group !== manifest.group ? (
            <Menu.Separator className={MENU.separator} />
          ) : null}
          <Menu.Item
            className={`${MENU.item} h-auto min-h-12 items-start py-2`}
            onSelect={() => onPick(manifest.id)}
          >
            <span className="grid min-w-0 gap-0.5">
              <span className="font-medium">{manifest.label}</span>
              <span className="whitespace-normal text-meta text-text-3">
                {manifest.description}
                {state === 'needs-setup' ? ' Needs setting up first.' : ''}
              </span>
            </span>
          </Menu.Item>
        </Fragment>
      ))}
    </>
  );
}

const loaded = new Map<string, ComponentType<PanelProps>>();
function panelFor(id: string): ComponentType<PanelProps> | null {
  const load = sourcePanels[id];
  if (!load) return null;
  let c = loaded.get(id);
  if (!c) {
    c = lazy(load);
    loaded.set(id, c);
  }
  return c;
}

/** The one "Add people" button: a menu built from the sources, and the window of the chosen one. */
export function AddPeople({
  ctx,
  jobId,
  jobPublicId,
  jobTitle,
  onDone,
  variant = 'primary',
}: {
  ctx: SourceCtx;
  /** Secondary whenever another button is the page's next step. */
  variant?: 'primary' | 'secondary';
} & Pick<PanelProps, 'jobId' | 'jobPublicId' | 'jobTitle' | 'onDone'>) {
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const Panel = useMemo(() => (active ? panelFor(active) : null), [active]);
  if (menuSources(ctx).length === 0) return null;

  return (
    <>
      <Menu.Root>
        <Menu.Trigger asChild>
          <Button type="button" variant={variant}>
            <UserPlus aria-hidden strokeWidth={1.5} />
            Add people
            <ChevronDown aria-hidden strokeWidth={1.5} className="size-4" />
          </Button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={6} collisionPadding={12} className={`${MENU.panel} w-[22rem]`}>
            <SourceOptions
              ctx={ctx}
              onPick={(id) => {
                setActive(id);
                setOpen(true);
              }}
            />
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {Panel ? (
        <Suspense fallback={null}>
          <Panel
            open={open}
            onOpenChange={setOpen}
            jobId={jobId}
            jobPublicId={jobPublicId}
            jobTitle={jobTitle}
            onDone={onDone}
          />
        </Suspense>
      ) : null}
    </>
  );
}
