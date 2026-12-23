import path from 'node:path';
import type { NextConfig } from 'next';
import { staticRedirects } from './lib/redirects';

const nextConfig: NextConfig = {
  // Lets `next dev` and `next build` run side by side without sharing a
  // build directory (NEXT_DIST_DIR=.next-dev for the dev server).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Worktree + parent lockfiles confuse tracing; pin to this app's package root.
  outputFileTracingRoot: path.join(__dirname, '../..'),
  // Dev browser often uses 127.0.0.1 while Next binds localhost.
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  // The page's CSS (about 20 KB) rides in the HTML, so the first paint doesn't wait for a stylesheet.
  // viewTransition: pages cross-fade on navigation (app/template.tsx).
  experimental: { inlineCss: true },
  // The hero and band photos ask for these qualities; Next 16 will refuse any not listed.
  images: { qualities: [75, 78, 80, 82] },
  // The dev badge sits on the account row (bottom-left) or the phone tab bar (bottom-right) and takes their clicks.
  devIndicators: false,
  async redirects() {
    return staticRedirects();
  },
  async headers() {
    // The careers-page snippet keeps one URL forever: browsers recheck it hourly (ETag), the
    // CDN keeps it until the next deploy.
    return [
      // Belt and braces with robots.txt and the page-level robots tag: the app is never listed.
      {
        source: '/:area(jobs|assistants|campaigns|people|contacts|calls|reports|products|settings|agents|admin|c|invitations|reset-password|design-system|status)/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      {
        source: '/:area(jobs|assistants|campaigns|people|contacts|calls|reports|products|settings|agents|admin|c|invitations|reset-password|design-system|status)',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      {
        source: '/embed.js',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=3600, s-maxage=31536000, stale-while-revalidate=86400' }],
      },
    ];
  },
  async rewrites() {
    // Same-origin API access in development, so the session cookie is
    // first-party and SameSite=Lax works without cross-origin complexity.
    const api = process.env.API_URL ?? 'http://localhost:3001';
    return [
      // Auth only — leave /api/health for the Next route (compose liveness).
      { source: '/api/auth/:path*', destination: `${api}/api/auth/:path*` },
      { source: '/backend/:path*', destination: `${api}/:path*` },
    ];
  },
};

export default nextConfig;
