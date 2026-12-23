/**
 * A small web server on 127.0.0.1 that plays a customer's own system: it writes down every request and
 * answers as told. Routes by path: /ok, /slow, /fail, /flaky, /redirect, /huge, /html, /truncated, /echo,
 * /order/<n> (JSON). Nothing here leaves this machine.
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Seen {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  at: number;
}

export interface CustomerSystem {
  url: string;
  port: number;
  seen: Seen[];
  /** Reset the log and the counters for /flaky. */
  reset(): void;
  /** Answer /slow after this long (default 1500 ms). */
  slowMs: number;
  /** Make a path answer with a status and body from now on. */
  answer(path: string, status: number, body: unknown): void;
  close(): Promise<void>;
}

export async function startCustomerSystem(): Promise<CustomerSystem> {
  const seen: Seen[] = [];
  const fixed = new Map<string, { status: number; body: unknown }>();
  let flaky = 0;
  const system = { slowMs: 1500 } as CustomerSystem;

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const path = req.url ?? '/';
      seen.push({ method: req.method ?? '', path, headers: req.headers, body: Buffer.concat(chunks).toString(), at: Date.now() });
      const route = path.split('?')[0]!;
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const set = fixed.get(route);
      if (set) return json(set.status, set.body);
      if (route === '/slow') return void setTimeout(() => !res.destroyed && json(200, { status: 'late' }), system.slowMs);
      if (route === '/fail') return json(500, { error: 'boom' });
      if (route === '/flaky') return json(++flaky === 1 ? 503 : 200, { status: 'shipped' });
      if (route === '/redirect') {
        res.writeHead(302, { location: `${system.url}/ok` });
        return void res.end();
      }
      if (route === '/huge') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ blob: 'x'.repeat(200_000) }));
      }
      if (route === '/huge-chunked') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('y'.repeat(40_000));
        return void setTimeout(() => res.end('y'.repeat(40_000)), 10);
      }
      if (route === '/html') {
        res.writeHead(200, { 'content-type': 'text/html' });
        return void res.end('<html>hello</html>');
      }
      if (route === '/truncated') {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
        res.write('{"status":"sh');
        return void setTimeout(() => res.destroy(), 20);
      }
      const order = /^\/order\/(\d+)$/.exec(route);
      if (order) return json(200, { orderNumber: order[1], status: order[1] === '1042' ? 'shipped' : 'packed', items: [{ name: 'Rice' }, { name: 'Dal' }], secretNote: 'internal' });
      if (route === '/echo') return json(200, { method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() });
      return json(200, { status: 'ok' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  Object.assign(system, {
    url: `http://127.0.0.1:${port}`,
    port,
    seen,
    reset: () => {
      seen.length = 0;
      fixed.clear();
      flaky = 0;
      system.slowMs = 1500;
    },
    answer: (path: string, status: number, body: unknown) => void fixed.set(path, { status, body }),
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  });
  return system;
}
