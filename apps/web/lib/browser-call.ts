/**
 * Talk to a call in the browser on our own engine. The browser plays the phone line: it speaks
 * the same stream protocol a carrier does (8 kHz, 16-bit PCM in base64), so the caller hears
 * exactly what a phone call sounds like.
 */

const RATE = 8000;
const FRAME = 160; // 20 ms at 8 kHz
const SPEAKING_RMS = 0.02;

// Collects the mic in 20 ms frames, already at the context's 8 kHz.
const WORKLET = `
class Grab extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; }
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf.push(ch[i]);
      if (this.buf.length === ${FRAME}) { this.port.postMessage(new Float32Array(this.buf)); this.buf = []; }
    }
    return true;
  }
}
registerProcessor('grab', Grab);`;

export interface BrowserCallEvents {
  onState: (state: 'connecting' | 'live' | 'ended' | 'failed', reason?: string) => void;
  onAgentSpeaking: (speaking: boolean) => void;
  /** Milliseconds from when you stopped talking to when the agent started replying. */
  onReplyGap: (ms: number) => void;
}

export interface BrowserCall {
  end: () => void;
  /** How loud each side is right now, 0 to 1, for something on screen that moves with the voices. */
  levels: () => { agent: number; you: number };
}

/** Loudness as a 0 to 1 level, the way it is heard: ordinary speech lands above the middle, a quiet room at nothing. */
const levelOf = (rms: number) => (rms < 0.01 ? 0 : Math.min(1, Math.sqrt(rms) * 2.4));

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** The microphone and the sound of this browser, ready for a call. */
export interface CallAudio {
  mic: MediaStream;
  ctx: AudioContext;
  grab: AudioWorkletNode;
  close: () => void;
}

/** This browser has no way to carry a call: the microphone is fine, its sound is not. */
export class CallAudioError extends Error {}

/**
 * Asks for the microphone and gets the sound ready. A caller for whom a started call costs something does this first,
 * straight from the press: a refusal, or a browser that cannot do it, is then known before the call exists.
 */
export async function openCallAudio(): Promise<CallAudio> {
  let ctx: AudioContext | undefined;
  let mic: MediaStream | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    mic?.getTracks().forEach((t) => t.stop());
    void ctx?.close();
  };
  try {
    try {
      ctx = new AudioContext({ sampleRate: RATE }); // before anything is waited for: Safari starts sound only from a press
      void ctx.resume();
    } catch {
      // told below, after the microphone's own answer
    }
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const code = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    try {
      if (!ctx) throw new Error('no audio context');
      await ctx.audioWorklet.addModule(code);
      const grab = new AudioWorkletNode(ctx, 'grab');
      ctx.createMediaStreamSource(mic).connect(grab);
      return { mic, ctx, grab, close };
    } catch (e) {
      throw new CallAudioError(e instanceof Error ? e.message : String(e));
    } finally {
      URL.revokeObjectURL(code);
    }
  } catch (e) {
    close();
    throw e;
  }
}

/** `audio`: opened by the caller already; otherwise it is opened here. */
export async function startBrowserCall(streamUrl: string, callId: string, ev: BrowserCallEvents, audio?: CallAudio): Promise<BrowserCall> {
  ev.onState('connecting');
  const { mic, ctx, grab, close } = audio ?? (await openCallAudio());
  const heard = ctx.createAnalyser(); // on the way to the speakers, so it measures what is being heard now
  heard.fftSize = 256;
  heard.connect(ctx.destination);
  const samples = new Float32Array(heard.fftSize);
  let youRms = 0;

  const ws = new WebSocket(streamUrl);
  const streamSid = `browser-${crypto.randomUUID()}`;
  let seq = 1;
  let ended = false;

  // What the agent says: queued back to back; a "clear" (you talked over it) drops the rest.
  let playAt = 0;
  let playing: AudioBufferSourceNode[] = [];
  let agentTalking = false;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  let youStoppedAt: number | null = null;
  let youTalking = false;

  const finish = (state: 'ended' | 'failed', reason?: string) => {
    if (ended) return;
    ended = true;
    clearTimeout(quietTimer);
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: 'stop', stream_sid: streamSid }));
    ws.close();
    close();
    ev.onAgentSpeaking(false);
    ev.onState(state, reason);
  };

  // A microphone unplugged or taken by another app: the call cannot go on, so say so now.
  mic.getAudioTracks().forEach((t) => t.addEventListener('ended', () => finish('failed', 'The microphone stopped working.')));

  ws.onopen = () => {
    ws.send(JSON.stringify({ event: 'connected' }));
    ws.send(
      JSON.stringify({
        event: 'start',
        sequence_number: seq++,
        stream_sid: streamSid,
        start: {
          stream_sid: streamSid,
          call_sid: callId,
          account_sid: 'browser',
          from: 'browser',
          to: 'browser',
          media_format: { encoding: 'base64', sample_rate: String(RATE), bit_rate: '128kbps' },
        },
      }),
    );
    ev.onState('live');
  };

  ws.onmessage = (msg) => {
    const data = JSON.parse(String(msg.data)) as { event?: string; media?: { payload?: string } };
    if (data.event === 'clear') {
      playing.forEach((s) => s.stop());
      playing = [];
      playAt = 0;
      return;
    }
    if (data.event !== 'media' || !data.media?.payload) return;
    const raw = Uint8Array.from(atob(data.media.payload), (c) => c.charCodeAt(0));
    const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
    const buf = ctx.createBuffer(1, pcm.length, RATE);
    const out = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) out[i] = pcm[i]! / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(heard);
    playAt = Math.max(playAt, ctx.currentTime);
    src.start(playAt);
    playAt += buf.duration;
    playing.push(src);
    src.onended = () => (playing = playing.filter((s) => s !== src));

    if (!agentTalking) {
      agentTalking = true;
      ev.onAgentSpeaking(true);
      if (youStoppedAt !== null) ev.onReplyGap(Math.round(performance.now() - youStoppedAt));
      youStoppedAt = null;
    }
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      agentTalking = false;
      ev.onAgentSpeaking(false);
    }, (playAt - ctx.currentTime) * 1000 + 300);
  };

  ws.onclose = () => finish('ended');
  ws.onerror = () => finish('failed', 'The call line could not be reached.');

  grab.port.onmessage = (e: MessageEvent<Float32Array>) => {
    const f = e.data;
    let sum = 0;
    const pcm = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const v = Math.max(-1, Math.min(1, f[i]!));
      sum += v * v;
      pcm[i] = v * 32767;
    }
    // Reply gap: the moment your voice drops after you were talking.
    youRms = Math.sqrt(sum / f.length);
    const loud = youRms > SPEAKING_RMS;
    if (loud) {
      youTalking = true;
      youStoppedAt = null;
    } else if (youTalking) {
      youTalking = false;
      youStoppedAt = performance.now();
    }
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        event: 'media',
        sequence_number: seq,
        stream_sid: streamSid,
        media: { chunk: seq++, timestamp: String(Math.round(ctx.currentTime * 1000)), payload: b64(new Uint8Array(pcm.buffer)) },
      }),
    );
  };

  return {
    end: () => finish('ended'),
    levels: () => {
      if (ended) return { agent: 0, you: 0 };
      heard.getFloatTimeDomainData(samples);
      return { agent: levelOf(Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)), you: levelOf(youRms) };
    },
  };
}
