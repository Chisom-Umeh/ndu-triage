// Writes deploy/deploy-code.js: an async arrow function for the Cloudflare API connector
// that uploads deploy/worker.js as the Worker "ndu-triage" and enables its workers.dev route.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const name = process.argv[2] || 'ndu-triage';
const src = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
// Optional: deploy/firebase-web-config.json = { "firebase": {apiKey, authDomain, projectId, appId, ...}, "recaptchaEnterpriseSiteKey": "..." }
const cfgUrl = new URL('./firebase-web-config.json', import.meta.url);
const bindings = existsSync(cfgUrl) ? [{ type: 'plain_text', name: 'FIREBASE_WEB_CONFIG', text: JSON.stringify(JSON.parse(readFileSync(cfgUrl, 'utf8'))) }] : [];
const code = `async () => {
  const code = ${JSON.stringify(src)};
  const metadata = { main_module: 'worker.js', compatibility_date: '2026-11-01', bindings: ${JSON.stringify(bindings)} };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');
  const up = await cloudflare.request({ method: 'PUT', path: \`/accounts/\${accountId}/workers/scripts/${name}\`, body: form });
  const sd = await cloudflare.request({ method: 'POST', path: \`/accounts/\${accountId}/workers/scripts/${name}/subdomain\`, body: { enabled: true, previews_enabled: false } });
  return { ok: up.success, id: up.result && up.result.id, subdomain: sd.success };
}`;
writeFileSync(new URL('./deploy-code.js', import.meta.url), code);
console.log('deploy-code.js', code.length);
