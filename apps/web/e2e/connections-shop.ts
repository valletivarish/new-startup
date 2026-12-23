/** The customer's own system for 16-connections.spec.ts, on this machine. */

import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';

/** The customer's own system, on this machine. It asks for the secret on a look-up and writes down everything it is sent. */
const SHOP_PORT = 4371;
export const SHOP = `http://127.0.0.1:${SHOP_PORT}`;
export const TOKEN = 'city-foods-token-71c9e4b2';
interface Hit {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
}
export const hits: Hit[] = [];
let shop: Server | undefined;
export const hitsOf = (method: string, path: string) => hits.filter((h) => h.method === method && h.path === path);


export async function startShop() {
  shop = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      hits.push({ method: req.method ?? 'GET', path, headers: req.headers });
      const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      const m = /^\/orders\/([^/]+)(\/confirm)?$/.exec(path);
      if (!m) return json(404, { error: 'no such page' });
      if (req.method === 'GET') {
        if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: 'wrong key' });
        return json(200, { orderNumber: m[1], status: 'out for delivery', expected: 'today by 6 pm' });
      }
      return json(200, { orderNumber: m[1], confirmed: true });
    });
  });
  await new Promise<void>((ok) => shop!.listen(SHOP_PORT, '127.0.0.1', ok));
}
export async function stopShop() {
  await new Promise<void>((ok) => (shop ? shop.close(() => ok()) : ok()));
}
