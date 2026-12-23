export type AnswerType =
  | { type: 'text'; max_chars?: number }
  | { type: 'number'; min?: number; max?: number }
  | { type: 'yes_no' }
  | { type: 'date' }
  | { type: 'choice'; options: string[] };

export type Value = string | number | boolean;
export type Op = 'is' | 'is_not' | 'more_than' | 'less_than' | 'between' | 'one_of' | 'is_empty' | 'not_empty';
export type TimeOp = 'before' | 'after' | 'between' | 'weekday';
export type Cond =
  | { detail: string; op: Op; value?: Value | Value[] }
  | { time: 'now'; op: TimeOp; value: Value | Value[] };
export interface Rule { if: Cond; go: string }

export const ARROW_KEYS = ['next', 'otherwise', 'on_no_reply', 'on_unclear', 'on_timeout', 'on_failure', 'on_not_found', 'on_no_times'] as const;
export type ArrowKey = (typeof ARROW_KEYS)[number];
export type Arrows = Partial<Record<ArrowKey, string>>;
interface Base extends Arrows { id: string; name: string }

/** What parseSteps accepts when a step's setting is missing (BRD defaults). */
export const DEFAULTS = { attempts: 3, timeout_seconds: 90, mode: 'exact', interruptible: true, required: true, ring_seconds: 25, silence_seconds: 7 } as const;

// Added (optional, with the BRD default when missing): Say.mode, Say.interruptible, Ask.required/attempts/timeout_seconds/answer, Save.answer.
export interface Say extends Base { type: 'say'; text: string; mode?: 'exact' | 'guided'; interruptible?: boolean }
export interface Ask extends Base {
  type: 'ask'; text: string; save_as: string; required?: boolean; answer?: AnswerType;
  attempts?: number; timeout_seconds?: number; rules?: Rule[];
}
export interface Check extends Base { type: 'check'; rules: Rule[] }
export interface Save extends Base { type: 'save'; find: string; save_as: string; answer?: AnswerType }
export interface Web extends Base {
  type: 'web'; action_id: string; inputs: Record<string, string>;
  keep: Record<string, { save_as: string; type: AnswerType }>;
}
export interface Docs extends Base { type: 'docs'; source_ids: string[]; question?: string }
export interface Person extends Base {
  type: 'person'; numbers: string[]; whisper: string; ring_seconds?: number;
  hours?: { from: string; to: string };
}
export interface Book extends Base {
  type: 'book'; action: 'book' | 'move' | 'cancel' | 'message'; minutes: number;
  day_from?: string; time_from?: string; save_as?: string;
}
export interface End extends Base { type: 'end'; outcome: string; closing: string }
export type Step = Say | Ask | Check | Save | Web | Docs | Person | Book | End;

export interface Steps { start: string; items: Step[]; layout?: Record<string, { x: number; y: number }> }

export interface Known {
  fields: string[];
  outcomes: { code: string; label: string }[];
  results: string[];
  // `address` is added (optional): the action's web address, so a private or non-https address is caught.
  actions: Record<string, { name: string; kind: 'read' | 'write'; inputs: { name: string; required: boolean }[]; address?: string }>;
  sources: string[];
  calendarConnected: boolean;
  handoverAvailable: boolean;
  allowedNumbers: string[];
  forbidden: (text: string) => string | null;
}

export interface Problem { stepId: string | null; step: number | null; field?: string; code: string; message: string; blocks: boolean }

export interface Facts {
  now: Date;
  timeZone: string;
  details: Record<string, string>;
  fill: (text: string, values: Record<string, string>) => string;
  say: { dateReadBack: (spokenDate: string) => string; cannotAnswer: string; retry: (question: string) => string };
  locale: string;
}

export interface PathEntry {
  stepId: string; name: string; type: string; arrow: string;
  saved?: { key: string; value: Value }; at: string; reason?: string;
}

export interface State {
  at: string | null; saved: Record<string, Value>; tries: number; silences: number;
  readBack: string | null; startedAt: string; path: PathEntry[]; ended: boolean;
  // Added (optional): how the call ended, so a repeated event after the end gets the same answer.
  end?: { outcome: string; closing: string; system: boolean };
}

export type Event =
  | { type: 'answer'; value: Value }
  | { type: 'unclear' }
  | { type: 'declined' }
  | { type: 'confirmed'; yes: boolean }
  | { type: 'no_reply' }
  | { type: 'timeout' }
  | { type: 'spoken' }
  // `stepId` is the one the move gave: a late or repeated result is then never taken for the next step's.
  | { type: 'result'; stepId: string; outcome: 'ok' | 'timeout' | 'failed' | 'not_found' | 'no_times'; fields?: Record<string, unknown> }
  | { type: 'time_up' };

export type Then =
  | { do: 'listen'; stepId: string; question: string; answer: AnswerType; optional: boolean; readBack: boolean; silenceSeconds: number; limitSeconds: number }
  | { do: 'guide'; stepId: string; instruction: string; interruptible: boolean }
  | { do: 'find'; stepId: string; find: string; answer: AnswerType }
  | { do: 'web'; stepId: string; actionId: string; inputs: Record<string, Value> }
  | { do: 'docs'; stepId: string; sourceIds: string[]; question: string | null }
  | { do: 'book'; stepId: string; action: string; minutes: number; day: Value | null; time: Value | null }
  | { do: 'person'; stepId: string; numbers: string[]; whisper: string; ringSeconds: number }
  | { do: 'end'; outcome: string; closing: string; system: boolean };

/** `repeat` is true when the event did not fit the step: nothing changed, and `then` must not be acted on again. An end move's `closing` is spoken after `say`. */
export interface Move { repeat?: true; state: State; say: { text: string; interruptible: boolean }[]; then: Then }

export const SYSTEM_OUTCOMES = ['needs_person', 'no_reply', 'unclear', 'timed_out', 'step_failed', 'no_answer', 'voicemail', 'engine_error',
  // A person answered and the call was passed to them. Ours: the BRD names no code for it.
  'handed_over'];
