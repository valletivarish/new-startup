'use client';

import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/icon-button';
import { nextIndex, Segmented } from '@/components/ui/segmented';
import {
  previewUrl,
  VOICE_IDS,
  VOICE_STYLES,
  VOICES,
  type VoicePersona,
  type VoiceStyle,
} from '@/lib/voices';

const STYLE_OPTIONS = (Object.keys(VOICE_STYLES) as VoiceStyle[]).map((value) => ({ value, label: VOICE_STYLES[value].label }));

/**
 * The eight voices as a radio group, each with a play button that plays the opening line of a call
 * in that voice (and in the chosen style, when there is one). Arrow keys move the choice, as in any radio group.
 */
export function VoicePicker({
  value,
  onChange,
  style,
  onStyleChange,
  disabled,
}: {
  value: VoicePersona;
  onChange: (v: VoicePersona) => void;
  /** Leave out to hide the style choice (the workspace default has none). */
  style?: VoiceStyle;
  onStyleChange?: (s: VoiceStyle) => void;
  disabled?: boolean;
}) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<VoicePersona | null>(null);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => () => audio.current?.pause(), []);

  function preview(v: VoicePersona) {
    const el = (audio.current ??= new Audio());
    if (playing === v) {
      el.pause();
      setPlaying(null);
      return;
    }
    el.src = previewUrl(v, style ?? 'warm');
    el.onended = () => setPlaying(null);
    el.onerror = () => setPlaying(null);
    void el.play().then(
      () => setPlaying(v),
      () => setPlaying(null),
    );
  }

  function onKey(e: React.KeyboardEvent, i: number) {
    const n = nextIndex(e.key, i, VOICE_IDS.length);
    if (n === null) return;
    e.preventDefault();
    const v = VOICE_IDS[n]!;
    onChange(v);
    radios.current[n]?.focus();
  }

  return (
    <div className="grid gap-5">
      <div role="radiogroup" aria-label="Voice" className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2">
        {VOICE_IDS.map((v, i) => {
          const checked = v === value;
          return (
            <div
              key={v}
              className={cn(
                'flex items-center gap-2 rounded-input border bg-canvas py-1.5 pl-3 pr-1.5 transition-colors',
                checked ? 'border-accent shadow-[inset_0_0_0_1px_var(--accent)]' : 'border-border hover:border-text-3',
              )}
            >
              <button
                ref={(el) => {
                  radios.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                disabled={disabled}
                onClick={() => onChange(v)}
                onKeyDown={(e) => onKey(e, i)}
                className="min-w-0 flex-1 rounded-[6px] py-1 text-left focus-visible:outline-offset-2 disabled:cursor-not-allowed"
              >
                <span className="block text-label font-medium text-text">{VOICES[v].name}</span>
                <span className="block truncate text-meta text-text-3">
                  {VOICES[v].gender} · {VOICES[v].sound}
                </span>
              </button>
              <IconButton
                size="sm"
                variant="quiet"
                label={playing === v ? `Stop ${VOICES[v].name}` : `Hear ${VOICES[v].name}`}
                onClick={() => preview(v)}
              >
                {playing === v ? <Pause aria-hidden /> : <Play aria-hidden />}
              </IconButton>
            </div>
          );
        })}
      </div>
      {style && onStyleChange ? (
        <div className="grid justify-items-start gap-1.5">
          <span className="text-label font-medium text-text">Speaking style</span>
          <Segmented
            label="Speaking style"
            options={STYLE_OPTIONS}
            value={style}
            onValueChange={(s) => onStyleChange(s)}
            collapseBelow="sm"
          />
          <span className="text-meta text-text-3">{VOICE_STYLES[style].hint}. Play a voice to hear it in this style.</span>
        </div>
      ) : null}
    </div>
  );
}
