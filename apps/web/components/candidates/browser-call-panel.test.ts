import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../../lib/api';
import { callProblem } from './browser-call-panel';

describe('callProblem: why a practice call failed, and what to do', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('names a blocked microphone and a missing one', () => {
    expect(callProblem(new DOMException('Permission denied', 'NotAllowedError'))).toMatch(/microphone is blocked/);
    expect(callProblem(new DOMException('x', 'NotFoundError'))).toMatch(/No microphone/);
    expect(callProblem('The microphone stopped working.')).toMatch(/microphone stopped working/);
  });

  it('blames our side, not their internet, when the call line cannot be reached while they are online', () => {
    expect(callProblem('The call line could not be reached.')).toMatch(/on our side, not your internet/);
  });

  it('says it is the internet when the browser is offline or a request never leaves', () => {
    expect(callProblem(new TypeError('Failed to fetch'))).toMatch(/internet/);
    vi.stubGlobal('navigator', { onLine: false });
    expect(callProblem(new Error('anything'))).toMatch(/internet/);
  });

  it('says it is our side when the server fails, and passes on a limit we set', () => {
    expect(callProblem(new ApiClientError(500, { code: 'internal', message: 'x' }))).toMatch(/on our side/);
    expect(callProblem(new ApiClientError(429, { code: 'limit', message: 'The test line is busy. Retry in a minute.' }))).toMatch(/busy/);
    expect(callProblem(new Error('something odd'))).toMatch(/on our side/);
  });
});
