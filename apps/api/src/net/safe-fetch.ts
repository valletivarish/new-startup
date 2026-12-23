/**
 * The one way our servers send a request to an address a customer typed (actions, website import, webhooks).
 *
 * What it guarantees (BRD 05 4.2 "Address check"):
 *  - the name is looked up here and every address it points to must be public; one private answer refuses it;
 *  - the connection goes to the address that was checked (the lookup is pinned), so a name that changes
 *    between check and use cannot reach another address;
 *  - a redirect is never followed: the caller sees the status and `location` and decides;
 *  - the time limit covers connecting, sending and reading; the reply is read up to `maxBytes`, never more.
 *
 * `new URL` already turns decimal, octal, hex and short forms of an IPv4 address (2130706433, 0177.0.0.1,
 * 0x7f.1, 127.1) into dotted form, and IPv6 literals into a canonical one; the checks below run on that.
 */

import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { LookupFunction } from "node:net";

export type SafeFetchFailure =
  | "bad_address"
  | "not_public"
  | "redirect"
  | "timed_out"
  | "unreachable"
  | "too_large";
export type SafeFetchResult =
  | {
      ok: true;
      status: number;
      contentType: string | null;
      body: Buffer;
      location: string | null;
      /** The X-Robots-Tag header(s), joined; absent from a reply that has none. */
      robotsTag?: string | null;
    }
  /** `sent`: the request had left us, so a write may have happened. */
  | { ok: false; reason: SafeFetchFailure; sent: boolean };
export interface SafeFetchRequest {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal;
}
export type Lookup = (hostname: string) => Promise<string[]>;

/** Every address a name points to. */
const systemLookup: Lookup = async (hostname) =>
  (await dns.promises.lookup(hostname, { all: true, verbatim: true })).map(
    (a) => a.address,
  );

// IPv4 ranges that are not the public internet: [start, prefix length].
const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

const v4Number = (ip: string) =>
  ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);

function publicV4(ip: string): boolean {
  const n = v4Number(ip);
  return !V4_BLOCKED.some(
    ([start, bits]) =>
      Math.floor(n / 2 ** (32 - bits)) ===
      Math.floor(v4Number(start) / 2 ** (32 - bits)),
  );
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function v6Groups(ip: string): number[] | null {
  if (net.isIPv6(ip) === false) return null;
  let h = ip;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (dotted) {
    const [a = 0, b = 0, c = 0, d = 0] = dotted[1]!.split(".").map(Number);
    h =
      h.slice(0, dotted.index) +
      ((a << 8) | b).toString(16) +
      ":" +
      ((c << 8) | d).toString(16);
  }
  const [head = "", tail] = h.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill =
    tail === undefined
      ? []
      : Array<string>(8 - left.length - right.length).fill("0");
  const groups = [...left, ...fill, ...right].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

/**
 * True only for an address on the public internet. IPv6 is an allow-list: global unicast (2000::/3) minus the
 * documentation, Teredo and benchmarking ranges; 6to4 is judged by the IPv4 address inside it. Everything else
 * (::, ::1, ::ffff:a.b.c.d, 64:ff9b::/96, fc00::/7, fe80::/10, ff00::/8) is refused, whatever IPv4 address it wraps.
 */
export function isPublicAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return publicV4(ip);
  const g = v6Groups(ip.split("%")[0] ?? "");
  if (!g || ip.includes("%")) return false;
  const [a = 0, b = 0, c = 0] = g;
  if (a < 0x2000 || a > 0x3fff) return false;
  if (a === 0x2002)
    return publicV4(
      `${g[1]! >> 8}.${g[1]! & 255}.${g[2]! >> 8}.${g[2]! & 255}`,
    );
  if (a === 0x2001 && (b === 0 || b === 0xdb8 || (b === 2 && c === 0)))
    return false;
  if (a === 0x3fff && b < 0x1000) return false;
  return true;
}

const NOT_PUBLIC = "That address is not public.";

/** https, port 443, no user name or password, a real host. `allowPrivate` (tests, the practice setup) also lets http and any port through. */
function parseTarget(raw: string, allowPrivate: boolean): URL | "bad_address" {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "bad_address";
  }
  if (url.username || url.password || !url.hostname) return "bad_address";
  if (
    !allowPrivate &&
    (url.protocol !== "https:" || (url.port !== "" && url.port !== "443"))
  )
    return "bad_address";
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return "bad_address";
  return url;
}

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

/** The typed address only, for a form: null when it may be saved, else the sentence to show. */
export function addressProblem(raw: string): string | null {
  const url = parseTarget(raw.trim(), false);
  if (url === "bad_address")
    return "Enter a full address that starts with https:// and has no user name, password or port.";
  const host = hostOf(url);
  if (net.isIP(host) && !isPublicAddress(host)) return NOT_PUBLIC;
  if (/^localhost\.?$|\.localhost\.?$|\.local\.?$|\.internal\.?$/i.test(host))
    return NOT_PUBLIC;
  return null;
}

/** Headers the caller may never set: the connection's own. */
const OWN_HEADERS =
  /^(host|content-length|connection|transfer-encoding|upgrade|te|trailer|proxy-.*)$/i;

export function createSafeFetch(deps: {
  allowPrivate: boolean;
  lookup?: Lookup;
}): (r: SafeFetchRequest) => Promise<SafeFetchResult> {
  const lookup = deps.lookup ?? systemLookup;

  return async (r) => {
    const url = parseTarget(r.url, deps.allowPrivate);
    if (url === "bad_address")
      return { ok: false, reason: "bad_address", sent: false };
    const host = hostOf(url);

    let address: string;
    try {
      const answers = net.isIP(host)
        ? [host]
        : await withTimeout(lookup(host), r.timeoutMs, r.signal);
      if (answers.length === 0)
        return { ok: false, reason: "unreachable", sent: false };
      // One private answer refuses the name: which one the connection would pick is not ours to guess.
      if (!deps.allowPrivate && !answers.every(isPublicAddress))
        return { ok: false, reason: "not_public", sent: false };
      address = answers[0]!;
    } catch (err) {
      return {
        ok: false,
        reason:
          (err as Error).name === "TimeoutError" ? "timed_out" : "unreachable",
        sent: false,
      };
    }

    return send(url, address, r);
  };
}

function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (e: Error) => reject(e);
    const timer = setTimeout(
      () =>
        stop(Object.assign(new Error("timed out"), { name: "TimeoutError" })),
      ms,
    );
    const onAbort = () =>
      stop(Object.assign(new Error("aborted"), { name: "TimeoutError" }));
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    p.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    });
  });
}

function send(
  url: URL,
  address: string,
  r: SafeFetchRequest,
): Promise<SafeFetchResult> {
  return new Promise((resolve) => {
    let sent = false;
    let done = false;
    const finish = (res: SafeFetchResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      r.signal?.removeEventListener("abort", onAbort);
      resolve(res);
    };
    const fail = (reason: SafeFetchFailure) => {
      finish({ ok: false, reason, sent });
      req?.destroy();
    };
    const onAbort = () => fail("timed_out");
    const timer = setTimeout(() => fail("timed_out"), r.timeoutMs);

    // The connection uses the address checked above; the name stays for the Host header and the certificate.
    const pinned: LookupFunction = (_name, options, cb) => {
      const family = net.isIPv6(address) ? 6 : 4;
      if ((options as { all?: boolean }).all)
        (
          cb as unknown as (
            e: null,
            a: { address: string; family: number }[],
          ) => void
        )(null, [{ address, family }]);
      else cb(null, address, family);
    };

    const headers: Record<string, string> = { "accept-encoding": "identity" };
    for (const [k, v] of Object.entries(r.headers ?? {}))
      if (!OWN_HEADERS.test(k)) headers[k.toLowerCase()] = v;
    const body = r.body === undefined ? null : Buffer.from(r.body);
    if (body) headers["content-length"] = String(body.length);

    const lib = url.protocol === "https:" ? https : http;
    let req: ReturnType<typeof http.request> | undefined;
    try {
      req = lib.request(
        {
          protocol: url.protocol,
          hostname: hostOf(url),
          port: url.port || (url.protocol === "https:" ? 443 : 80),
          path: url.pathname + url.search,
          method: r.method ?? "GET",
          headers,
          lookup: pinned,
          agent: false,
          // The certificate is checked against the name, never against the pinned address.
          ...(net.isIP(hostOf(url)) ? {} : { servername: hostOf(url) }),
        },
        (res) => {
          const declared = Number(res.headers["content-length"]);
          if (Number.isFinite(declared) && declared > r.maxBytes)
            return fail("too_large");
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > r.maxBytes) return fail("too_large");
            chunks.push(c);
          });
          res.on("end", () =>
            finish({
              ok: true,
              status: res.statusCode ?? 0,
              contentType:
                typeof res.headers["content-type"] === "string"
                  ? res.headers["content-type"]
                  : null,
              body: Buffer.concat(chunks),
              location:
                typeof res.headers.location === "string"
                  ? res.headers.location
                  : null,
              robotsTag: [res.headers["x-robots-tag"]].flat().filter(Boolean).join(", ") || null,
            }),
          );
          // A reply cut off half way is not a reply.
          res.on("aborted", () =>
            finish({ ok: false, reason: "unreachable", sent }),
          );
          res.on("error", () =>
            finish({ ok: false, reason: "unreachable", sent }),
          );
        },
      );
    } catch {
      // A request the library refuses to build (an invalid header): nothing was sent.
      return finish({ ok: false, reason: "unreachable", sent: false });
    }
    // From the moment the connection is up, the request may reach the customer's system.
    req.on("socket", (s) =>
      s.once(
        url.protocol === "https:" ? "secureConnect" : "connect",
        () => (sent = true),
      ),
    );
    req.on("error", () => finish({ ok: false, reason: "unreachable", sent }));
    // A reply cut short by the server closing the connection.
    req.on("close", () => finish({ ok: false, reason: "unreachable", sent }));
    if (r.signal?.aborted) return onAbort();
    r.signal?.addEventListener("abort", onAbort, { once: true });
    req.end(body ?? undefined);
  });
}
