/**
 * A small web server on 127.0.0.1 that plays a company's website for the import tests: pages it is told about,
 * every request written down. Never reaches outside this machine.
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Page {
  status?: number;
  type?: string;
  body?: string | Buffer;
  /** For a redirect. */
  location?: string;
  /** Extra reply headers, such as X-Robots-Tag. */
  headers?: Record<string, string>;
}

export interface SiteServer {
  /** http://127.0.0.1:port */
  origin: string;
  pages: Map<string, Page>;
  /** Paths asked for, in order. */
  requests: string[];
  html(path: string, body: string): void;
  close(): Promise<void>;
}

export async function startSite(): Promise<SiteServer> {
  const pages = new Map<string, Page>();
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? '');
    const page = pages.get((req.url ?? '').split('?')[0]!) ?? { status: 404, type: 'text/plain', body: 'not found' };
    res.statusCode = page.status ?? 200;
    if (page.location) res.setHeader('location', page.location);
    for (const [k, v] of Object.entries(page.headers ?? {})) res.setHeader(k, v);
    res.setHeader('content-type', page.type ?? 'text/html; charset=utf-8');
    res.end(page.body ?? '');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    pages,
    requests,
    html: (path, body) => void pages.set(path, { body: `<!doctype html><html><head><title>${path}</title></head><body>${body}</body></html>` }),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
