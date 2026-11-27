// Bundles the Vite output (dist/) into a single Cloudflare Worker module (deploy/worker.js).
// /config.json is served from the FIREBASE_WEB_CONFIG variable so the Firebase project can be
// connected without rebuilding. Firebase web config values are public identifiers, not secrets.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
const root = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const files = {};
(function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files['/' + relative(root, p)] = { type: TYPES[extname(n)] || 'application/octet-stream', body: readFileSync(p, 'utf8') }; } })(root);
const worker = `const FILES = ${JSON.stringify(files)};
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=()' };
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/config.json') {
      if (!env.FIREBASE_WEB_CONFIG) return new Response('{}', { status: 200, headers: { 'content-type': 'application/json', ...SEC } });
      return new Response(env.FIREBASE_WEB_CONFIG, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...SEC } });
    }
    const f = FILES[url.pathname] || FILES['/index.html'];
    const immutable = url.pathname.startsWith('/assets/');
    return new Response(f.body, { headers: { 'content-type': f.type, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', ...SEC } });
  },
};
`;
writeFileSync(new URL('./worker.js', import.meta.url), worker);
console.log('worker.js', worker.length, 'bytes,', Object.keys(files).length, 'files');
