// Local-only storage. No names, no phone numbers: a visit is keyed by a short code.
const VKEY = 'ndu.visits.v1';
const QKEY = 'ndu.queue.v1';

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export function listVisits() { return read(VKEY); }
export function saveVisit(v) {
  const all = read(VKEY).filter((x) => x.id !== v.id);
  all.unshift(v);
  write(VKEY, all.slice(0, 500));
}
export function getVisit(id) { return read(VKEY).find((v) => v.id === id); }
export function clearVisits() { write(VKEY, []); write(QKEY, []); }
export function nextCode() {
  const n = Number(localStorage.getItem('ndu.counter') || '0') + 1;
  localStorage.setItem('ndu.counter', String(n));
  const d = new Date();
  return `V${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}-${String(n).padStart(3, '0')}`;
}

export function queue() { return read(QKEY); }
export function enqueue(job) {
  const q = read(QKEY).filter((j) => !(j.visitId === job.visitId && j.lang === job.lang));
  q.push({ ...job, queuedAt: new Date().toISOString() });
  write(QKEY, q);
}
export function dequeue(job) { write(QKEY, read(QKEY).filter((j) => !(j.visitId === job.visitId && j.lang === job.lang))); }

export function toCSV(visits) {
  const head = ['code', 'date', 'age_months', 'sex', 'overall', 'classifications', 'referred'];
  const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = visits.map((v) => [v.id, v.date, v.ageMonths, v.sex, v.result?.overall, (v.result?.classifications || []).map((c) => c.name).join('; '), v.result?.needsReferral ? 'yes' : 'no'].map(esc).join(','));
  return [head.join(','), ...rows].join('\n');
}
