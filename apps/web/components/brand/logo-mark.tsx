import Link from 'next/link';
import { BRAND } from '../../lib/brand';
import { cn } from '../ui/cn';
import { Agent } from './agent';
import type { AgentState } from './agent-draw';

const PX = {
  sm: 20, // inline
  md: 28, // brand row, card headers
  lg: 40, // transcript card avatar, auth panel
  xl: 72, // a large standalone mark
} as const;

export type LogoMarkSize = keyof typeof PX;

/**
 * The AI agent itself (./agent), in pearl on the app's dark surfaces, as the website's chat button
 * draws it. The brand row (BrandLink) uses the website's voice-bars logo instead. Decorative;
 * the wordmark or a label names it. `live`: its eyes follow the pointer and it lifts under it,
 * as the website's nav mark does. Pass `state` only where it mirrors a real call.
 */
export function LogoMark({
  size = 'md',
  state,
  live = false,
  className,
}: {
  size?: LogoMarkSize;
  state?: AgentState;
  live?: boolean;
  className?: string;
}) {
  return <Agent size={PX[size]} state={state} colour="pearl" follow={live} hoverable={live} className={className} />;
}

export interface BrandLinkProps {
  href?: string;
  className?: string;
  /** @deprecated The brand row always draws the website's logo at its one size. Ignored. */
  markSize?: LogoMarkSize | 'hero';
  /** @deprecated The mark is always alive (reduced motion keeps it still). Ignored. */
  animate?: boolean;
  labelClassName?: string;
}

/** The website's logo (five voice bars, as components/landing/footer.tsx draws it). */
function Bars() {
  return (
    <svg width="26" height="22" viewBox="0 0 26 22" aria-hidden fill="currentColor" className="shrink-0">
      <rect x="0" y="8" width="3" height="6" rx="1.5" />
      <rect x="5.5" y="4" width="3" height="14" rx="1.5" />
      <rect x="11.5" y="0" width="3" height="22" rx="1.5" />
      <rect x="17.5" y="4" width="3" height="14" rx="1.5" />
      <rect x="23" y="8" width="3" height="6" rx="1.5" />
    </svg>
  );
}

/** The logo and the wordmark, 600, as a link (home by default), as the website's nav draws them. The name comes from lib/brand. */
export function BrandLink({ href = '/', className, labelClassName, name = BRAND.name }: BrandLinkProps & { name?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        'inline-flex min-h-11 min-w-0 items-center gap-2 rounded-input text-section font-semibold tracking-[-0.03em] text-text no-underline',
        className,
      )}
    >
      <Bars />
      <span className={cn('truncate', labelClassName)}>{name}</span>
    </Link>
  );
}
