'use client';

import type { ReactNode } from 'react';
import { InsertButtons } from '@/components/calling/insert-buttons';
import { VoicePicker } from '@/components/voice/voice-picker';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { SCREENING_LANGUAGE_LABEL, type ScreeningLanguage } from '@/lib/api';
import { DEFAULT_VOICE, PREMIUM_LANGUAGES, type VoicePersona, type VoiceStyle } from '@/lib/voices';
import type { AssistantConfig } from './assistants-api';
import { callLengthProblem, controlId, isLanguage, languageCode, limitOf, PREMIUM_MINUTES, premiumReason, preview } from './words';

export interface StepProps {
  config: AssistantConfig;
  /** Change the settings: gets the current ones, returns the new ones. */
  edit: (change: (c: AssistantConfig) => AssistantConfig) => void;
  canEdit: boolean;
  /** Limit problems by control path (words.limitProblems). */
  problems: Record<string, string>;
}

/** Controls of a person without edit rights are switched off together; their buttons are not drawn. */
export const Controls = ({ canEdit, children }: { canEdit: boolean; children: ReactNode }) => (
  <fieldset disabled={!canEdit} className="m-0 grid min-w-0 gap-5 border-0 p-0">
    {children}
  </fieldset>
);

const count = (value: string, path: string) => {
  const max = limitOf(path);
  return max && value.length > max * 0.8 ? `${value.length.toLocaleString('en-US')} of ${max.toLocaleString('en-US')} characters.` : undefined;
};

/** The variables a text may use: the built-in ones, the saved answers' keys and the starting point's contact fields. */
export const variableKeys = (c: AssistantConfig, extra: readonly string[]) => ['first_name', 'name', 'company', ...c.fields.map((f) => f.key), ...extra];

function Text({
  path,
  label,
  hint,
  value,
  onChange,
  rows = 3,
  problems,
  keys,
  answers = [],
  placeholder,
}: {
  path: string;
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  problems: StepProps['problems'];
  /** Show how the text reads for a sample person, when it uses {{names}}. */
  keys?: readonly string[];
  /** Keys of the questions' saved answers: known only after the call, so no Insert button for them. */
  answers?: readonly string[];
  placeholder?: string;
}) {
  const used = count(value, path);
  const shown = used ? <>{hint} {used}</> : hint;
  return (
    <div className="grid gap-2">
      <Field label={label} hint={shown} error={problems[path]}>
        <Textarea id={controlId(path)} rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      </Field>
      {keys ? <InsertButtons id={controlId(path)} value={value} onChange={onChange} keys={keys.filter((k) => !answers.includes(k))} /> : null}
      {keys && value.includes('{{') ? (
        <p className="m-0 text-meta text-text-2">
          <span className="font-medium text-text">The person hears: </span>
          {preview(value, keys)}
        </p>
      ) : null}
    </div>
  );
}

export function GoalStep({ config: c, edit, canEdit, problems, keys }: StepProps & { keys: readonly string[] }) {
  return (
    <Controls canEdit={canEdit}>
      <Text
        path="purpose"
        label="In your own words, what should the call do?"
        hint="One or two sentences. For example: remind the person of their appointment and ask them to confirm."
        value={c.purpose}
        problems={problems}
        onChange={(purpose) => edit((x) => ({ ...x, purpose }))}
      />
      <Text
        path="conversation.greeting"
        label="Greeting"
        hint={'The call always names your company in the opening: if this greeting does not, it is added. If someone asks whether they are talking to a person or a machine, it always says it is an automated assistant.'}
        value={c.conversation.greeting}
        problems={problems}
        keys={keys}
        answers={c.fields.map((f) => f.key)}
        onChange={(greeting) => edit((x) => ({ ...x, conversation: { ...x.conversation, greeting } }))}
      />
      <Text
        path="conversation.closing"
        label="Closing"
        hint="Said once at the end, then the call ends."
        value={c.conversation.closing}
        problems={problems}
        keys={keys}
        answers={c.fields.map((f) => f.key)}
        onChange={(closing) => edit((x) => ({ ...x, conversation: { ...x.conversation, closing } }))}
      />
      <Text
        path="conversation.instructions"
        label="Extra instructions"
        hint="Anything else it should know or follow. Our own rules come last and cannot be changed. It never asks for a code, PIN, password, card or bank number."
        rows={5}
        value={c.conversation.instructions}
        problems={problems}
        keys={keys}
        answers={c.fields.map((f) => f.key)}
        onChange={(instructions) => edit((x) => ({ ...x, conversation: { ...x.conversation, instructions } }))}
      />
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <Field label="What kind of call is this?" hint="Sales and marketing calls can be tried in your browser. Ringing people with them is not available yet.">
          <Select
            id={controlId('callPurpose')}
            value={c.callPurpose ?? ''}
            onChange={(e) => edit((x) => ({ ...x, callPurpose: e.target.value === '' ? null : (e.target.value as 'service' | 'promotional') }))}
          >
            <option value="">Choose one (needed to go live)</option>
            <option value="service">Service: people expect this call</option>
            <option value="promotional">Sales and marketing</option>
          </Select>
        </Field>
        <Field label="Will this call decide if someone gets a job, a loan, medical care or a house?" hint="Most shops say No.">
          <Select
            id={controlId('affectsAPerson')}
            value={c.affectsAPerson === null ? '' : c.affectsAPerson ? 'yes' : 'no'}
            onChange={(e) => edit((x) => ({ ...x, affectsAPerson: e.target.value === '' ? null : e.target.value === 'yes' }))}
          >
            <option value="">Choose one (needed to go live)</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </Select>
        </Field>
      </div>
    </Controls>
  );
}

const PACE = [
  { value: 'slower', label: 'Slower' },
  { value: 'normal', label: 'Normal' },
  { value: 'faster', label: 'Faster' },
] as const;
const FORMALITY = [
  { value: 'friendly', label: 'Friendly' },
  { value: 'formal', label: 'Formal' },
] as const;

export function SoundStep({
  config: c,
  edit,
  canEdit,
  problems,
  longestSeconds,
  defaultVoice,
}: StepProps & { longestSeconds: number | null; defaultVoice: { name: string; minutesPerMinute: number } | null }) {
  const language = languageCode(c.identity.primaryLanguage);
  const minutes = c.conversation.maxCallSeconds === null ? '' : String(Math.round(c.conversation.maxCallSeconds / 60));
  const lengthProblem = callLengthProblem(c.conversation.maxCallSeconds === null ? null : c.conversation.maxCallSeconds / 60, longestSeconds);
  const premium = premiumReason(c);
  return (
    <div className="grid gap-6">
      <Controls canEdit={canEdit}>
        <Field label="Language" className="max-w-xs">
          <Select
            id={controlId('identity.primaryLanguage')}
            value={isLanguage(language) ? language : 'en'}
            onChange={(e) => edit((x) => ({ ...x, identity: { ...x.identity, primaryLanguage: `${e.target.value}-IN`, languages: [`${e.target.value}-IN`] } }))}
          >
            {(Object.keys(SCREENING_LANGUAGE_LABEL) as ScreeningLanguage[]).map((code) => (
              <option key={code} value={code}>
                {SCREENING_LANGUAGE_LABEL[code]}
                {PREMIUM_LANGUAGES.includes(code) ? ` (${PREMIUM_MINUTES.toLowerCase()})` : ''}
              </option>
            ))}
          </Select>
        </Field>
      </Controls>
      <div className="grid gap-1.5">
        <span className="text-label font-medium text-text">Voice</span>
        <VoicePicker
          value={(c.identity.voice ?? DEFAULT_VOICE) as VoicePersona}
          onChange={(voice) => edit((x) => ({ ...x, identity: { ...x.identity, voice } }))}
          style={c.conversation.style}
          onStyleChange={(style: VoiceStyle) => edit((x) => ({ ...x, conversation: { ...x.conversation, style } }))}
          disabled={!canEdit}
        />
        {c.identity.voice === null && defaultVoice ? (
          <p className="m-0 text-meta text-text-3">
            New assistants start with the {defaultVoice.name} voice. Calls with it use {defaultVoice.minutesPerMinute} minutes for each minute.
          </p>
        ) : null}
      </div>
      {premium ? <Alert kind="info">{premium}</Alert> : null}
      <Controls canEdit={canEdit}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <span className="text-label font-medium text-text">Pace</span>
            <Segmented
              label="Pace"
              options={PACE.map((p) => ({ value: p.value, label: p.label }))}
              value={c.conversation.pace}
              onValueChange={(pace) => edit((x) => ({ ...x, conversation: { ...x.conversation, pace } }))}
            />
          </div>
          <div className="grid gap-1.5">
            <span className="text-label font-medium text-text">Formality</span>
            <Segmented
              label="Formality"
              options={FORMALITY.map((p) => ({ value: p.value, label: p.label }))}
              value={c.conversation.formality}
              onValueChange={(formality) => edit((x) => ({ ...x, conversation: { ...x.conversation, formality } }))}
            />
          </div>
        </div>
        <Text
          path="identity.persona"
          label="How it should sound"
          hint="For example: calm and helpful, like a good person on the front desk."
          rows={2}
          value={c.identity.persona}
          problems={problems}
          onChange={(persona) => edit((x) => ({ ...x, identity: { ...x.identity, persona } }))}
        />
        <Field
          label="Longest call, in minutes"
          hint={`Leave it empty to use your company’s longest call${longestSeconds ? `, ${Math.floor(longestSeconds / 60)} minutes` : ''}. At the limit it wraps up politely, and the line is cut 30 seconds later.`}
          error={lengthProblem}
          className="max-w-xs"
        >
          <Input
            id={controlId('conversation.maxCallSeconds')}
            type="number"
            inputMode="numeric"
            min={1}
            max={30}
            value={minutes}
            onChange={(e) =>
              edit((x) => ({ ...x, conversation: { ...x.conversation, maxCallSeconds: e.target.value === '' ? null : Math.round(Number(e.target.value) * 60) } }))
            }
          />
        </Field>
      </Controls>
    </div>
  );
}
