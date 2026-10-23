import {
  ArrowUpRight,
  Bot,
  Code,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  Plug,
  UserPlus,
  Webhook,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../ui/cn';
import { CONTAINER, SECTION } from './kit';
import { NavAgent } from './nav-liquid';
import { FLAGS, supportedTools, type Tool, type ToolId } from './tools';

const ICON: Record<ToolId, LucideIcon> = {
  careers: Globe,
  csv: FileSpreadsheet,
  manual: UserPlus,
  zoho: Plug,
  zapier: Workflow,
  make: Workflow,
  n8n: Workflow,
  'power-automate': Workflow,
  api: Code,
  mcp: Bot,
  dashboard: LayoutDashboard,
  webhooks: Webhook,
};

const ROW =
  'group relative flex items-start gap-3.5 rounded-2xl border border-site-line bg-white/[0.04] p-4 transition-[background-color,border-color] duration-200';

// The flow's thin connectors, drawn on laptops only: each row reaches into the gap beside it,
// a vertical line joins the rows, and one line runs from there into the HRVoice card.
const LINE = 'bg-white/20';

function Row({ tool }: { tool: Tool }) {
  const Icon = ICON[tool.id];
  const body = (
    <>
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-site-line text-white/85">
        <Icon strokeWidth={1.5} className="size-[1.125rem]" />
      </span>
      <span className="min-w-0 flex-1 pr-5">
        <span className="block text-[0.9375rem] font-medium tracking-[-0.01em] text-white">{tool.name}</span>
        <span className="mt-1 block text-[0.8125rem] leading-relaxed text-site-fg-2">{tool.line}</span>
      </span>
      {tool.href ? (
        <ArrowUpRight
          aria-hidden
          strokeWidth={1.5}
          className="absolute right-4 top-4 size-4 text-white/60 transition-transform duration-200 motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5"
        />
      ) : null}
    </>
  );
  return tool.href ? (
    <a
      href={tool.href}
      {...(tool.href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={cn(ROW, 'no-underline hover:border-white/30 hover:bg-white/[0.08] focus-visible:outline-white')}
    >
      {body}
    </a>
  ) : (
    <div className={ROW}>{body}</div>
  );
}

function Column({ id, title, tools, side }: { id: string; title: string; tools: Tool[]; side: 'in' | 'out' }) {
  return (
    <div data-reveal className="min-w-0">
      <h3 id={id} className="m-0 text-[0.75rem] font-medium uppercase tracking-[0.08em] text-white/60">
        {title}
      </h3>
      <ul role="list" aria-labelledby={id} className="m-0 mt-4 grid list-none gap-3 p-0">
        {tools.map((tool, i) => (
          <li key={tool.id} className="relative">
            <Row tool={tool} />
            {/* A stub into the gap, and the vertical line down to the next row. */}
            <span
              aria-hidden
              className={cn('absolute top-1/2 hidden h-px w-8 lg:block', LINE, side === 'in' ? '-right-8' : '-left-8')}
            />
            {i < tools.length - 1 ? (
              <span
                aria-hidden
                className={cn(
                  'absolute top-1/2 hidden h-[calc(100%+0.75rem)] w-px lg:block',
                  LINE,
                  side === 'in' ? '-right-8' : '-left-8',
                )}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The middle of the flow: HRVoice, joined to both columns. */
function Hub() {
  return (
    <div data-reveal className="relative mx-auto w-full max-w-[20rem] self-center">
      <span aria-hidden className={cn('absolute -left-8 top-1/2 hidden h-px w-8 lg:block', LINE)} />
      <span aria-hidden className={cn('absolute -right-8 top-1/2 hidden h-px w-8 lg:block', LINE)} />
      <div className="flex flex-col items-center rounded-[22px] border border-site-line bg-white/[0.04] px-6 py-10 text-center">
        <NavAgent size={44} />
        <p className="m-0 mt-4 text-[1.375rem] font-normal tracking-[-0.02em] text-white">HRVoice</p>
        <p className="m-0 mt-2 max-w-[16rem] text-[0.9375rem] leading-relaxed text-site-fg-2">
          Calls each candidate and writes down their answers.
        </p>
      </div>
    </div>
  );
}

/**
 * Landing section (#tools), between How it works and Pricing: where candidates come in, HRVoice in
 * the middle, and where results go, joined by thin lines on laptops; stacked on phones. Only what
 * is live shows; the flags in ./tools decide.
 */
export function ToolsSection() {
  const tools = supportedTools(FLAGS);
  return (
    <section id="tools" aria-labelledby="tools-title" className={cn(SECTION, 'border-t border-site-line')}>
      <div className={CONTAINER}>
        <div data-reveal className="max-w-[40rem]">
          <h2 id="tools-title" className="site-h2 m-0 text-white">
            Bring candidates from wherever they apply
          </h2>
          <p className="m-0 mt-5 text-[1.0625rem] leading-relaxed text-site-fg-2">
            Add them your usual way. Read the results in HRVoice, or have them sent to your own systems.
          </p>
        </div>
        <div className="mt-10 grid gap-10 md:mt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,17rem)_minmax(0,1fr)] lg:items-center lg:gap-x-16 lg:gap-y-0">
          <Column id="tools-in" title="Where candidates come from" tools={tools.filter((t) => t.group === 'in')} side="in" />
          <Hub />
          <Column id="tools-out" title="Where results go" tools={tools.filter((t) => t.group === 'out')} side="out" />
        </div>
      </div>
    </section>
  );
}
