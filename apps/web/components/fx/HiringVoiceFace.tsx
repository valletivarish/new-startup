import { AudioLines } from 'lucide-react';
import type { AgentState } from '../brand/agent-draw';

/**
 * The agent's avatar on the app's light surfaces: the glass character in ink. Decorative, so
 * nothing is announced; a StatusTag or StatusIndicator beside it says the state in words.
 */
export function HiringVoiceFace({
  size = 40,
  state = 'idle',
}: {
  /** Ignored. Pass `state` instead. */
  working?: boolean;
  /** What a real call is doing right now (agentStateFor). Leave out when there is no call. */
  state?: AgentState;
  /** Width and height in px. */
  size?: number;
}) {
  void state;
  return (
    <span aria-hidden style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-[10px] border border-border bg-subtle text-text-2">
      <AudioLines strokeWidth={1.5} className="size-1/2" />
    </span>
  );
}
