'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { SIGN_IN_HREF, SIGNUP_HREF } from './kit';
import { IconButton } from '../ui/icon-button';
import { cn } from '../ui/cn';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '../ui/sheet';

export interface SiteMenuLink {
  /** A section on the page ("#pricing") or another page on the site ("/developers"). */
  href: `#${string}` | `/${string}`;
  label: string;
}

export interface SiteMenuProps {
  /** The page's sections, in page order. */
  links: readonly SiteMenuLink[];
  /** The menu button. */
  className?: string;
}

/**
 * The website's menu below 1024px, where the header's nav group doesn't show: a menu button opening
 * a dark bottom sheet in the landing's colours, with the sections, Create account and Sign in. Following a link closes the
 * sheet and moves focus to the section it jumped to.
 * <SiteMenu links={[{ href: '#pricing', label: 'Pricing' }]} className="lg:hidden" />
 */
export function SiteMenu({ links, className }: SiteMenuProps) {
  const [open, setOpen] = useState(false);
  // The section a link jumped to, so closing the sheet can hand focus there.
  const jumpedTo = useRef<string | null>(null);

  // Focus follows the jump instead of returning to the menu button. Without a target, Sheet's default applies.
  const focusSection = (event: Event) => {
    const id = jumpedTo.current;
    jumpedTo.current = null;
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    event.preventDefault();
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <IconButton
          label="Menu"
          className={cn(
            'group/menu rounded-full border-white/15 bg-white/[0.06] text-[#f4efe6] hover:bg-white/[0.12]',
            className,
          )}
        >
          {/* two lines that turn into a cross while the menu is open */}
          <span aria-hidden className="relative block h-3 w-[18px]">
            <span className="absolute inset-x-0 top-0 h-[1.5px] rounded-full bg-current transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-[state=open]/menu:translate-y-[5.25px] group-data-[state=open]/menu:rotate-45" />
            <span className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-current transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-[state=open]/menu:-translate-y-[5.25px] group-data-[state=open]/menu:-rotate-45" />
          </span>
        </IconButton>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        onCloseAutoFocus={focusSection}
        className="rounded-t-[28px] border-white/10 bg-[#171412] text-[#f4efe6] [&>button:hover]:bg-white/10 [&>button]:text-[#f4efe6]"
      >
        <SheetHeader className="border-white/10">
          <SheetTitle className="text-[#f4efe6]">Menu</SheetTitle>
        </SheetHeader>
        <SheetBody className="pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <nav aria-label="Main">
            <ul role="list" className="m-0 grid list-none p-0">
              {links.map(({ href, label }, i) => (
                <li key={href} className="site-menu-in" style={{ animationDelay: `${60 + i * 45}ms` }}>
                  <a
                    href={href}
                    onClick={() => {
                      jumpedTo.current = href.startsWith('#') ? href.slice(1) : null;
                      setOpen(false);
                    }}
                    className="group/link flex min-h-16 items-center justify-between gap-4 border-b border-white/10 text-[1.625rem] font-semibold tracking-[-0.03em] text-[#f4efe6] no-underline transition-opacity duration-150 active:opacity-60"
                  >
                    {label}
                    <ArrowUpRight
                      aria-hidden
                      strokeWidth={1.75}
                      className="size-5 shrink-0 text-[#f4efe6]/45 transition-transform duration-200 group-hover/link:-translate-y-0.5 group-hover/link:translate-x-0.5"
                    />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="site-menu-in" style={{ animationDelay: `${60 + links.length * 45}ms` }}>
          <Link
            href={SIGNUP_HREF}
            onClick={() => setOpen(false)}
            className="mt-6 flex h-14 w-full items-center justify-center rounded-full bg-[#6b3bff] text-[1.0625rem] font-medium text-white no-underline transition-colors duration-150 hover:bg-[#5a2ee8]"
          >
            Create account
          </Link>
          <Link
            href={SIGN_IN_HREF}
            onClick={() => setOpen(false)}
            className="mt-3 flex h-14 w-full items-center justify-center rounded-full border border-white/20 text-[1.0625rem] font-medium text-[#f4efe6] no-underline transition-colors duration-150 hover:bg-white/10"
          >
            Sign in
          </Link>
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
