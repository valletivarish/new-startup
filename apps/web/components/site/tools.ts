/*
  Every way candidates come into HRVoice and where results go, as the landing page shows it.
  Zoho Recruit and the four no-code tools are built, but only listed once their flag is on
  (see FLAGS). The chat's answer about integrations is written from the same list, so the
  page and the helper can never disagree.
*/

export type ToolId =
  | 'careers' | 'csv' | 'manual' | 'zoho' | 'zapier' | 'make' | 'n8n' | 'power-automate' | 'api' | 'mcp'
  | 'dashboard' | 'webhooks';

export interface Tool {
  id: ToolId;
  name: string;
  line: string;
  group: 'in' | 'out';
  /** Where the tile goes. Null: not a link. */
  href: string | null;
}

export interface ToolFlags {
  zohoLive: boolean;
  noCodeLive: boolean;
}

/** The only place the build-time flags are read. Both default to off. */
export const FLAGS: ToolFlags = {
  zohoLive: process.env.NEXT_PUBLIC_ZOHO_LIVE === 'true',
  noCodeLive: process.env.NEXT_PUBLIC_NOCODE_LIVE === 'true',
};

export type NoCodeId = 'zapier' | 'make' | 'n8n' | 'power-automate';

/** Marketplace listing for each no-code tool. Null until it is published. */
export const NOCODE_LISTINGS: Record<NoCodeId, string | null> = {
  zapier: null, // [[FOUNDER]] Zapier listing URL once the app is published
  make: null, // [[FOUNDER]] Make listing URL once the app is published
  n8n: null, // [[FOUNDER]] n8n listing URL once the node is published
  'power-automate': null, // [[FOUNDER]] Power Automate connector URL once certified
};

const NOCODE_LINE = 'Add candidates and start calls from your other apps. No code needed.';

export function supportedTools(flags: ToolFlags, listings: Record<NoCodeId, string | null> = NOCODE_LISTINGS): Tool[] {
  const nocode = (id: NoCodeId, name: string): Tool => ({ id, name, line: NOCODE_LINE, group: 'in', href: listings[id] });
  return [
    { id: 'careers', name: 'Your careers page', line: 'Add one line of code and applicants can ask for a screening call right on your job page.', group: 'in', href: null },
    { id: 'csv', name: 'Spreadsheet and resumes', line: 'Upload a CSV or a batch of resumes. HRVoice finds each phone number.', group: 'in', href: null },
    { id: 'manual', name: 'One by one', line: 'Type a candidate in when someone sends you a name.', group: 'in', href: null },
    ...(flags.zohoLive
      ? [{ id: 'zoho', name: 'Zoho Recruit', line: 'Applicants on your Zoho jobs come in automatically; answers go back as a note.', group: 'in', href: null } as Tool]
      : []),
    ...(flags.noCodeLive
      ? [nocode('zapier', 'Zapier'), nocode('make', 'Make'), nocode('n8n', 'n8n'), nocode('power-automate', 'Power Automate')]
      : []),
    { id: 'api', name: 'API and libraries', line: 'Add jobs and candidates and start calls from your own code, in TypeScript or Python.', group: 'in', href: '/developers' },
    { id: 'mcp', name: 'AI assistants', line: 'Ask an AI assistant that supports MCP to add candidates and start calls for you.', group: 'in', href: '/developers#mcp' },
    { id: 'dashboard', name: 'HRVoice dashboard', line: 'The recording, transcript and each answer, sorted Meets all, Needs a look or Doesn’t meet.', group: 'out', href: null },
    { id: 'webhooks', name: 'Your own systems', line: 'Webhooks and the API send each finished call to the tools you already use.', group: 'out', href: '/developers#webhooks' },
  ];
}

/** The chat's answer to "does it connect to our ATS?", from the same list the page shows. */
export function integrationsAnswer(flags: ToolFlags): string {
  const parts = [
    'You can add candidates from a spreadsheet saved as CSV, from resumes, one by one, or with one line of code on your careers page so applicants can ask for their screening call there.',
  ];
  if (flags.zohoLive) parts.push('Zoho Recruit connects too: applicants on your Zoho jobs come in automatically and answers go back as a note.');
  if (flags.noCodeLive) parts.push('Zapier, Make, n8n and Power Automate work as well.');
  parts.push('Developers can use the API, webhooks and TypeScript and Python libraries, or an AI assistant through MCP.');
  parts.push(flags.zohoLive ? 'There is no direct link to other hiring software yet.' : 'There is no direct link to hiring software yet.');
  parts.push('Results stay in your HRVoice dashboard.');
  return parts.join(' ');
}

/** Developer-page contents without the no-code entry until its flag is on. */
export function withoutNoCode<T extends { href: string }>(items: readonly T[], flags: ToolFlags): T[] {
  return flags.noCodeLive ? [...items] : items.filter((i) => i.href !== '#no-code');
}
