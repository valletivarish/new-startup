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

const TILE =
  'group relative flex h-full flex-col rounded-2xl border border-site-line bg-white/[0.04] p-4 sm:p-5 transition-[background-color,border-color] duration-200';

function Tile({ tool }: { tool: Tool }) {
  const Icon = ICON[tool.id];
  const body = (
    <>
      <span aria-hidden className="grid size-9 place-items-center rounded-[10px] border border-site-line text-white/85">
        <Icon strokeWidth={1.5} className="size-[1.125rem]" />
      </span>
      {tool.href ? (
        <ArrowUpRight
          aria-hidden
          strokeWidth={1.5}
          className="absolute right-4 top-4 size-4 text-white/60 transition-transform duration-200 sm:right-5 sm:top-5 motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
        />
      ) : null}
      <span className="mt-4 text-[0.9375rem] font-medium tracking-[-0.01em] text-white sm:text-[1rem]">{tool.name}</span>
      <span className="mt-1.5 text-[0.8125rem] leading-relaxed text-site-fg-2 sm:text-[0.875rem]">{tool.line}</span>
    </>
  );
  return tool.href ? (
    <a
      href={tool.href}
      {...(tool.href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={cn(TILE, 'no-underline hover:border-white/30 hover:bg-white/[0.08] focus-visible:outline-white')}
    >
      {body}
    </a>
  ) : (
    <div className={TILE}>{body}</div>
  );
}

function Group({ id, title, tools, cols }: { id: string; title: string; tools: Tool[]; cols: string }) {
  return (
    <div data-reveal>
      <h3 id={id} className="m-0 text-[0.75rem] font-medium uppercase tracking-[0.08em] text-white/60">
        {title}
      </h3>
      <ul role="list" aria-labelledby={id} className={cn('m-0 mt-4 grid list-none grid-cols-2 gap-3 p-0 sm:gap-4', cols)}>
        {tools.map((tool) => (
          <li key={tool.id} className="min-w-0 max-sm:last:odd:col-span-2">
            <Tile tool={tool} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Landing section (#tools), between How it works and Pricing: every way candidates come in and
 * where results go. Only what is live shows; the flags in ./tools decide.
 */
export function ToolsSection() {
  const tools = supportedTools(FLAGS);
  const inbound = tools.filter((t) => t.group === 'in');
  // Columns that divide the inbound count evenly, so no tile sits alone on the last row.
  const cols = ({ 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-3', 9: 'lg:grid-cols-3', 10: 'lg:grid-cols-5' } as Record<number, string>)[inbound.length] ?? 'lg:grid-cols-4';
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
        <div className="mt-10 grid gap-10 md:mt-14 md:gap-12">
          <Group id="tools-in" title="Where candidates come from" tools={inbound} cols={cols} />
          <Group id="tools-out" title="Where results go" tools={tools.filter((t) => t.group === 'out')} cols={cols} />
        </div>
      </div>
    </section>
  );
}
