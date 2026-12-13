/** Gemini (Developer API or Vertex, by GEMINI_BASE_URL) behind the Llm interface. */

import type { Llm, LlmConfig, LlmJsonRequest, LlmRequest } from '../../llm/llm.js';
import { LlmError } from '../../llm/llm.js';
import { GEMINI_BASE } from './endpoint.js';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] } }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
};

const textOf = (r: GeminiResponse) => (r.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');

export class GeminiLlm implements Llm {
  constructor(private readonly config: LlmConfig) {}

  configured(): boolean {
    return Boolean(this.config.apiKey.trim());
  }

  private send(method: string, request: LlmRequest, extra: Record<string, unknown> = {}): Promise<Response> {
    const model = this.config.model?.trim() || DEFAULT_MODEL;
    const url = `${this.config.baseUrl || GEMINI_BASE}/models/${encodeURIComponent(model)}:${method}`;
    return (this.config.fetchFn ?? fetch)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.config.apiKey.trim() },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
        generationConfig: {
          ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
          ...(request.maxOutputTokens === undefined ? {} : { maxOutputTokens: request.maxOutputTokens }),
          ...extra,
        },
      }),
      ...(request.timeoutMs ? { signal: AbortSignal.timeout(request.timeoutMs) } : {}),
    });
  }

  private async generate(request: LlmRequest, extra?: Record<string, unknown>): Promise<string> {
    const res = await this.send('generateContent', request, extra);
    let body: GeminiResponse;
    try {
      body = JSON.parse(await res.text()) as GeminiResponse;
    } catch {
      throw new LlmError(`model returned an unreadable response (HTTP ${res.status})`, 'unreadable', res.status);
    }
    if (!res.ok) {
      throw new LlmError(`model request failed: HTTP ${res.status}`, 'http', res.status, body.error?.message?.trim() || undefined);
    }
    if (body.promptFeedback?.blockReason) throw new LlmError('model blocked the request', 'blocked', res.status);
    const text = textOf(body).trim();
    if (!text) throw new LlmError('model returned no text', 'empty', res.status);
    return text;
  }

  text(request: LlmRequest): Promise<string> {
    return this.generate(request);
  }

  async json(request: LlmJsonRequest): Promise<Record<string, unknown>> {
    const text = await this.generate(request, { responseMimeType: 'application/json', responseSchema: request.schema });
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new LlmError('model JSON is not an object', 'unreadable');
    }
    return parsed as Record<string, unknown>;
  }

  async *stream(request: LlmRequest): AsyncGenerator<string> {
    const res = await this.send('streamGenerateContent?alt=sse', request);
    if (!res.ok || !res.body) throw new LlmError(`model stream failed: HTTP ${res.status}`, 'http', res.status);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const delta = (frame: string): string => {
      const payload = frame
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(line.startsWith('data: ') ? 6 : 5))
        .join('\n')
        .trim();
      if (!payload || payload === '[DONE]') return '';
      let body: GeminiResponse;
      try {
        body = JSON.parse(payload) as GeminiResponse;
      } catch {
        return '';
      }
      if (body.promptFeedback?.blockReason) throw new LlmError('model blocked the request', 'blocked', res.status);
      return textOf(body);
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        buffer += (done ? '' : decoder.decode(value, { stream: true })).replace(/\r\n|\r/g, '\n');
        let split: number;
        while ((split = buffer.indexOf('\n\n')) !== -1) {
          const text = delta(buffer.slice(0, split));
          buffer = buffer.slice(split + 2);
          if (text) yield text;
        }
        if (done) {
          const text = buffer.trim() ? delta(buffer) : '';
          if (text) yield text;
          return;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}
