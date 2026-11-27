import './style.css';
import { classify, fastBreathingThreshold, OVERALL_LABEL } from './imci.js';
import { initAI, state as aiState, prepareDeviceModel, extractFindings, caregiverAdvice, LANGUAGES, refreshDeviceStatus } from './ai.js';
import * as store from './store.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Assessment form definition ----------
const SECTIONS = [
  { id: 'danger', title: 'General danger signs', always: true, note: 'Check every sick child.', fields: [
    ['unableToDrink', 'Not able to drink or breastfeed', 'check'],
    ['vomitsEverything', 'Vomits everything', 'check'],
    ['convulsionsHistory', 'Convulsions during this illness', 'check'],
    ['lethargic', 'Lethargic or unconscious', 'check'],
    ['convulsingNow', 'Convulsing now', 'check'],
  ] },
  { id: 'cough', title: 'Cough or difficult breathing', gate: 'cough', fields: [
    ['coughDays', 'For how many days?', 'number'],
    ['respRate', 'Breaths per minute', 'rr'],
    ['chestIndrawing', 'Chest indrawing', 'check'],
    ['stridor', 'Stridor in a calm child', 'check'],
    ['spo2', 'Oxygen saturation % (if pulse oximeter)', 'number'],
    ['hivPositive', 'Known HIV-exposed or HIV-infected', 'check'],
  ] },
  { id: 'diarrhoea', title: 'Diarrhoea', gate: 'diarrhoea', fields: [
    ['diarrhoeaDays', 'For how many days?', 'number'],
    ['bloodInStool', 'Blood in the stool', 'check'],
    ['restless', 'Restless, irritable', 'check'],
    ['sunkenEyes', 'Sunken eyes', 'check'],
    ['drinking', 'Offer the child fluid. Is the child:', 'radio', [['normal', 'Drinking normally'], ['eagerly', 'Drinking eagerly, thirsty'], ['poorly', 'Not able to drink or drinking poorly']]],
    ['skinPinch', 'Pinch the skin of the abdomen. It goes back:', 'radio', [['normal', 'Immediately'], ['slow', 'Slowly'], ['very_slow', 'Very slowly (more than 2 s)']]],
  ] },
  { id: 'fever', title: 'Fever', gate: 'fever', note: 'By history, feels hot, or temperature 37.5°C or above. Nigeria is a high malaria-risk area.', fields: [
    ['feverDays', 'For how many days?', 'number'],
    ['stiffNeck', 'Stiff neck', 'check'],
    ['rdt', 'Malaria rapid test (RDT)', 'radio', [['', 'Not done'], ['positive', 'Positive'], ['negative', 'Negative']]],
  ] },
  { id: 'nutrition', title: 'Acute malnutrition', always: true, fields: [
    ['oedema', 'Oedema of both feet', 'check'],
    ['muac', 'MUAC (mm)', 'muac'],
    ['appetite', 'Appetite test (if MUAC < 115 mm or oedema)', 'radio', [['', 'Not done'], ['passed', 'Passed'], ['failed', 'Failed']]],
  ] },
];

let findings = {};
let aiTouched = new Set();
let current = null; // { id, date, ageMonths, sex, weight, findings, result, advice: {lang: {text, source}} }

function renderAssess() {
  const el = $('#assess');
  el.innerHTML = SECTIONS.map((s) => {
    const gateOn = s.always || findings[s.gate];
    const gate = s.gate ? `<label class="switch"><input type="checkbox" data-k="${s.gate}" ${findings[s.gate] ? 'checked' : ''}><span></span>Does the child have ${s.title.toLowerCase()}?</label>` : '';
    const body = gateOn ? s.fields.map((f) => fieldHTML(...f)).join('') : '';
    return `<fieldset class="sec ${gateOn ? 'open' : ''}"><legend>${s.title}${aiTouched.has(s.gate) ? ' <span class="ai-dot" title="Suggested by AI, confirmed by you">AI</span>' : ''}</legend>${s.note ? `<p class="hint">${s.note}</p>` : ''}${gate}<div class="fields">${body}</div></fieldset>`;
  }).join('');
  el.querySelectorAll('input,select').forEach((inp) => inp.addEventListener('change', onField));
  el.querySelectorAll('input[type=number]').forEach((inp) => inp.addEventListener('input', onField));
  el.querySelectorAll('[data-timer]').forEach((b) => b.addEventListener('click', openTimer));
  updateHints();
}

function fieldHTML(k, label, type, opts) {
  const ai = aiTouched.has(k) ? ' ai' : '';
  const v = findings[k];
  if (type === 'check') return `<label class="chk${ai}"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
  if (type === 'number') return `<label class="num${ai}">${label}<input type="number" min="0" inputmode="decimal" data-k="${k}" value="${v ?? ''}"></label>`;
  if (type === 'rr') return `<label class="num${ai}">${label}<span class="inline"><input type="number" min="0" inputmode="numeric" data-k="respRate" value="${v ?? ''}"><button type="button" class="btn small" data-timer>⏱ 60 s timer</button></span><small id="rr-hint" class="hint"></small></label>`;
  if (type === 'muac') return `<label class="num${ai}">${label}<input type="number" min="50" max="250" inputmode="numeric" data-k="muac" value="${v ?? ''}"><span id="muac-band" class="band"></span></label>`;
  if (type === 'radio') return `<div class="radio${ai}"><span>${label}</span><div class="seg">${opts.map(([val, l]) => `<label><input type="radio" name="${k}" data-k="${k}" value="${val}" ${(v ?? '') === val ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>`;
  return '';
}

function onField(e) {
  const k = e.target.dataset.k;
  if (!k) return;
  if (e.target.type === 'checkbox') findings[k] = e.target.checked;
  else if (e.target.type === 'radio') findings[k] = e.target.value;
  else findings[k] = e.target.value === '' ? '' : Number(e.target.value);
  aiTouched.delete(k);
  const gates = SECTIONS.filter((s) => s.gate).map((s) => s.gate);
  if (gates.includes(k)) renderAssess(); else updateHints();
}

function age() { const v = $('#ageMonths').value; return v === '' ? null : Number(v); }

function updateHints() {
  const a = age();
  const t = a !== null ? fastBreathingThreshold(a) : null;
  const rr = $('#rr-hint');
  if (rr) rr.textContent = t ? `Fast breathing for this age: ${t} or more per minute.` : 'Enter age to see the fast-breathing cut-off.';
  const band = $('#muac-band');
  if (band) {
    const m = findings.muac;
    if (m === '' || m === undefined) { band.className = 'band'; band.textContent = ''; }
    else if (a !== null && a < 6) { band.className = 'band grey'; band.textContent = 'Not used under 6 months'; }
    else if (m < 115) { band.className = 'band red'; band.textContent = 'Red: below 115 mm'; }
    else if (m < 125) { band.className = 'band yellow'; band.textContent = 'Yellow: 115–124 mm'; }
    else { band.className = 'band green'; band.textContent = 'Green: 125 mm or more'; }
  }
  const h = $('#age-hint');
  if (a !== null && a < 2) { h.textContent = 'Under 2 months: use the IMCI sick young infant chart. Ndu does not cover this age.'; h.classList.add('warn'); }
  else if (a !== null && a >= 60) { h.textContent = 'Ndu covers children up to 5 years (59 months).'; h.classList.add('warn'); }
  else { h.textContent = a ? `${a} months ≈ ${(a / 12).toFixed(1)} years. Covers 2 months up to 5 years.` : 'Covers children aged 2 months up to 5 years.'; h.classList.remove('warn'); }
}

// ---------- Breath timer ----------
let timerInt = null, taps = 0;
function openTimer() { taps = 0; $('#tap-count').textContent = '0'; $('#timer-left').textContent = '60'; $('#timer-dlg').showModal(); }
$('#timer-start').addEventListener('click', () => {
  clearInterval(timerInt); taps = 0; $('#tap-count').textContent = '0';
  let left = 60; $('#timer-left').textContent = left;
  timerInt = setInterval(() => { left -= 1; $('#timer-left').textContent = left; if (left <= 0) { clearInterval(timerInt); timerInt = null; navigator.vibrate?.(300); } }, 1000);
});
$('#tap').addEventListener('click', () => { taps += 1; $('#tap-count').textContent = taps; });
$('#timer-use').addEventListener('click', () => { findings.respRate = taps; $('#timer-dlg').close(); clearInterval(timerInt); renderAssess(); });
$('#timer-close').addEventListener('click', () => { clearInterval(timerInt); $('#timer-dlg').close(); });

// ---------- Status chips ----------
function renderChips() {
  const online = navigator.onLine;
  const d = aiState.deviceStatus;
  const dLabel = { available: 'On-device AI ready', downloadable: 'On-device AI: tap to download', downloading: 'On-device AI downloading…', unavailable: 'On-device AI not on this browser', unknown: 'Checking on-device AI…' }[d] || d;
  const q = store.queue().length;
  $('#chips').innerHTML = `
    <span class="chip ${online ? 'ok' : 'off'}">${online ? '● Online' : '○ Offline'}</span>
    <button class="chip ${d === 'available' ? 'ok' : d === 'unavailable' ? 'off' : 'warn'}" id="chip-device" ${d === 'downloadable' ? '' : 'disabled'}>${dLabel}</button>
    <span class="chip ${aiState.cloudConfigured ? 'ok' : 'off'}">${aiState.cloudConfigured ? 'Cloud AI connected' : 'Cloud AI not set up'}</span>
    ${q ? `<span class="chip warn">${q} queued</span>` : ''}`;
  const cd = $('#chip-device');
  if (cd && d === 'downloadable') cd.addEventListener('click', async () => {
    cd.disabled = true;
    try { await prepareDeviceModel((p) => { cd.textContent = `Downloading Gemini Nano ${Math.round(p * 100)}%`; }); } catch (e) { cd.textContent = 'Download failed'; }
    renderChips();
  });
  $('#visit-count').textContent = store.listVisits().length || '';
}
window.addEventListener('online', () => { renderChips(); flushQueue(); });
window.addEventListener('offline', renderChips);

const SRC = { on_device: ['On-device · Gemini Nano', 'src-device'], in_cloud: ['Cloud · Gemini', 'src-cloud'] };
const srcBadge = (s) => { const [l, c] = SRC[s] || ['AI', 'src-device']; return `<span class="src ${c}">${l}</span>`; };

// ---------- Note -> suggested findings ----------
const SAMPLES = [
  'Mama say pikin na 1 year 6 months. Hot body since 3 days, dey cough 4 days. I count breathing 46 per minute. Running stomach 2 days, no blood. E dey drink well. MUAC 128 mm.',
  'Child is 9 months. Fever for 2 days, vomits everything since morning, very sleepy and hard to wake. Mother says no cough. MUAC 11.8 cm.',
  'Boy, 3 years. Watery stool for 3 days, now restless and crying, eyes look sunken, drinks eagerly when given water. No fever. MUAC 13.4 cm.',
];
let sampleIx = 0;
$('#btn-sample').addEventListener('click', () => { $('#note').value = SAMPLES[sampleIx++ % SAMPLES.length]; });

const LABELS = Object.fromEntries(SECTIONS.flatMap((s) => s.fields.map((f) => [f[0], f[1]])));
Object.assign(LABELS, { cough: 'Cough or difficult breathing', diarrhoea: 'Diarrhoea', fever: 'Fever', ageMonths: 'Age (months)' });

$('#btn-extract').addEventListener('click', async () => {
  const note = $('#note').value.trim();
  const st = $('#extract-status');
  if (!note) { st.textContent = 'Type a note first.'; return; }
  const btn = $('#btn-extract'); btn.disabled = true;
  try {
    if (aiState.deviceStatus === 'downloadable' || aiState.deviceStatus === 'downloading') {
      st.textContent = 'Preparing on-device model…';
      await prepareDeviceModel((p) => { st.textContent = `Downloading Gemini Nano ${Math.round(p * 100)}%`; }).catch(() => {});
      renderChips();
    }
    if (aiState.deviceStatus === 'unavailable' && !aiState.cloudConfigured) throw new Error('No on-device model in this browser and cloud AI is not set up. Fill the form by hand — the rules work fully offline.');
    st.textContent = 'Reading the note…';
    const { findings: sug, source } = await extractFindings(note);
    const keys = Object.keys(sug);
    if (!keys.length) { st.innerHTML = `Nothing clear enough to suggest. ${srcBadge(source)}`; return; }
    st.innerHTML = `${keys.length} suggestions ${srcBadge(source)}`;
    const box = $('#suggestions');
    box.hidden = false;
    box.innerHTML = `<ul class="sugs">${keys.map((k) => `<li><label><input type="checkbox" data-sk="${k}" checked> <b>${esc(LABELS[k] || k)}</b>: ${typeof sug[k] === 'boolean' ? (sug[k] ? 'Yes' : 'No') : esc(sug[k])}</label></li>`).join('')}</ul>
      <div class="row"><button class="btn primary" id="btn-apply">Apply ticked suggestions</button><button class="btn ghost" id="btn-dismiss">Dismiss</button></div>
      <p class="hint">Check each sign yourself. MUAC and breathing must be measured, not reported.</p>`;
    $('#btn-apply').addEventListener('click', () => {
      box.querySelectorAll('[data-sk]').forEach((c) => {
        if (!c.checked) return;
        const k = c.dataset.sk;
        if (k === 'ageMonths') { $('#ageMonths').value = sug[k]; return; }
        findings[k] = sug[k]; aiTouched.add(k);
      });
      box.hidden = true; renderAssess();
      $('#assess').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#btn-dismiss').addEventListener('click', () => { box.hidden = true; });
  } catch (e) {
    st.textContent = e.message || 'Could not read the note.';
  } finally { btn.disabled = false; }
});

// ---------- Classify ----------
$('#btn-classify').addEventListener('click', () => {
  const a = age();
  const result = classify({ ageMonths: a, findings });
  const box = $('#results');
  box.hidden = false;
  if (!result.ok) { box.innerHTML = `<div class="card result grey"><h2>Cannot classify</h2><p>${esc(result.message)}</p></div>`; box.scrollIntoView({ behavior: 'smooth' }); return; }
  current = { id: current?.id || $('#visit-code').dataset.code, date: new Date().toISOString(), ageMonths: a, sex: $('#sex').value, weight: $('#weight').value, findings: { ...findings }, result, advice: current?.advice || {} };
  store.saveVisit(current);
  renderResult();
  renderChips();
  box.scrollIntoView({ behavior: 'smooth' });
});

function referralNote(v) {
  const r = v.result;
  const L = [`REFERRAL NOTE — ${v.id}`, `Date: ${new Date(v.date).toLocaleString()}`, `Child: ${v.ageMonths} months${v.sex ? ', ' + v.sex : ''}${v.weight ? ', ' + v.weight + ' kg' : ''}`];
  if (r.dangers.length) L.push(`General danger signs: ${r.dangers.join('; ')}`);
  L.push('Classifications (WHO IMCI 2014):');
  r.classifications.forEach((c) => L.push(`  • ${c.name} [${c.severity.toUpperCase()}] — ${c.reasons.join('; ')}`));
  const f = v.findings;
  const meas = [];
  if (f.respRate !== undefined && f.respRate !== '') meas.push(`RR ${f.respRate}/min`);
  if (f.spo2 !== undefined && f.spo2 !== '') meas.push(`SpO2 ${f.spo2}%`);
  if (f.muac !== undefined && f.muac !== '') meas.push(`MUAC ${f.muac} mm`);
  if (f.rdt) meas.push(`Malaria RDT ${f.rdt}`);
  if (meas.length) L.push(`Measurements: ${meas.join(', ')}`);
  L.push('Pre-referral treatment given: ______________________', 'Referred by (CHEW): ______________________');
  return L.join('\n');
}

function renderResult() {
  const v = current, r = v.result;
  const box = $('#results');
  const langOpts = Object.entries(LANGUAGES).map(([k, l]) => `<option value="${k}">${l}${k === 'en' ? ' (on-device)' : ' (cloud)'}</option>`).join('');
  box.innerHTML = `
    <div class="card result ${r.overall}">
      <div class="overall"><span class="dot"></span><div><small>Overall</small><h2>${OVERALL_LABEL[r.overall]}</h2></div><span class="muted">${esc(v.id)}</span></div>
      ${r.classifications.map((c) => `
        <div class="cls ${c.severity}">
          <div class="cls-head"><span class="pill ${c.severity}">${c.severity === 'grey' ? 'To do' : c.severity.toUpperCase()}</span><b>${esc(c.name)}</b><small>${esc(c.module)}</small></div>
          <div class="why">Because: ${c.reasons.map(esc).join(' · ')}</div>
          <ul class="acts">${c.actions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
        </div>`).join('')}
      <p class="hint">Drug choice and dose: follow your national protocol and chart booklet.</p>
    </div>
    ${r.needsReferral ? `<div class="card"><div class="card-head"><h2>Referral note</h2><button class="btn small" id="btn-copy">Copy</button><button class="btn small ghost" id="btn-print">Print</button></div><pre class="note" id="ref-note">${esc(referralNote(v))}</pre></div>` : ''}
    <div class="card ai-card">
      <div class="card-head"><h2>Talk to the caregiver <span class="tag">AI assist</span></h2></div>
      <p class="hint">Plain-language advice written only from the classifications above. Read it aloud, check it, and correct anything that is wrong.</p>
      <div class="row"><select id="lang">${langOpts}</select><button class="btn primary" id="btn-advice">Write advice</button><span class="status" id="advice-status"></span></div>
      <div id="advice">${Object.values(v.advice || {}).map(adviceHTML).join('')}</div>
    </div>`;
  $('#btn-copy')?.addEventListener('click', async () => { await navigator.clipboard.writeText(referralNote(v)); $('#btn-copy').textContent = 'Copied'; });
  $('#btn-print')?.addEventListener('click', () => window.print());
  $('#btn-advice').addEventListener('click', () => runAdvice($('#lang').value));
}

function adviceHTML(a) {
  return `<div class="advice" data-lang="${a.lang}"><div class="adv-head"><b>${LANGUAGES[a.lang]}</b>${a.queued ? '<span class="src src-queue">Queued — will send when online</span>' : srcBadge(a.source)}</div>${a.text ? `<p>${esc(a.text).replace(/\n/g, '<br>')}</p>` : ''}</div>`;
}

async function runAdvice(lang) {
  const st = $('#advice-status');
  const btn = $('#btn-advice'); btn.disabled = true;
  st.textContent = 'Writing…';
  try {
    if (lang === 'en' && aiState.deviceStatus === 'downloadable') await prepareDeviceModel().catch(() => {});
    const a = await caregiverAdvice(current, current.result, lang);
    current.advice[lang] = a; store.saveVisit(current);
    st.textContent = '';
  } catch (e) {
    if (e.code === 'offline') {
      store.enqueue({ visitId: current.id, lang });
      current.advice[lang] = { lang, queued: true, text: '' };
      st.textContent = 'Offline: queued. It will be sent when the network returns.';
      if (!current.advice.en && aiState.deviceStatus === 'available') {
        try {
          const en = await caregiverAdvice(current, current.result, 'en');
          if (en.source === 'on_device') { current.advice.en = en; st.textContent = 'Offline: queued. English advice written on-device meanwhile.'; }
        } catch { /* ignore */ }
      }
      store.saveVisit(current);
    } else if (e.code === 'no-cloud') {
      st.textContent = 'Local-language advice needs cloud AI (not set up on this deployment). English works on-device.';
    } else {
      st.textContent = e.message || 'Could not write advice.';
    }
  } finally {
    btn.disabled = false;
    $('#advice').innerHTML = Object.values(current.advice).map(adviceHTML).join('');
    renderChips();
  }
}

async function flushQueue() {
  if (!navigator.onLine) return;
  for (const job of store.queue()) {
    const v = store.getVisit(job.visitId);
    if (!v) { store.dequeue(job); continue; }
    try {
      const a = await caregiverAdvice(v, v.result, job.lang);
      v.advice = v.advice || {}; v.advice[job.lang] = a; store.saveVisit(v); store.dequeue(job);
      if (current && current.id === v.id) { current = v; if (!$('#results').hidden) $('#advice').innerHTML = Object.values(current.advice).map(adviceHTML).join(''); }
    } catch { break; }
  }
  renderChips(); renderHistory();
}

// ---------- History ----------
function renderHistory() {
  const vs = store.listVisits();
  const q = store.queue();
  $('#queue-box').innerHTML = q.length ? `<p class="hint">${q.length} advice request(s) waiting for network.</p>` : '';
  $('#history').innerHTML = vs.length ? vs.map((v) => `<li><span class="dot ${v.result?.overall}"></span><div><b>${esc(v.id)}</b> · ${v.ageMonths} mo · ${new Date(v.date).toLocaleDateString()}<br><small>${(v.result?.classifications || []).map((c) => esc(c.name)).join(' · ')}</small></div><button class="btn small" data-open="${esc(v.id)}">Open</button></li>`).join('') : '<li class="muted">No visits yet.</li>';
  $('#history').querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openVisit(b.dataset.open)));
}
function openVisit(id) {
  const v = store.getVisit(id); if (!v) return;
  current = v; findings = { ...v.findings }; aiTouched = new Set();
  $('#ageMonths').value = v.ageMonths; $('#sex').value = v.sex || ''; $('#weight').value = v.weight || '';
  setCode(v.id); renderAssess(); switchTab('visit'); $('#results').hidden = false; renderResult();
}
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([store.toCSV(store.listVisits())], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ndu-visits-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
});
$('#btn-clear').addEventListener('click', () => { if (confirm('Delete all visits stored on this device?')) { store.clearVisits(); renderHistory(); renderChips(); } });

// ---------- Tabs / reset ----------
function switchTab(t) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  document.querySelectorAll('.tabpane').forEach((p) => { p.hidden = p.id !== `tab-${t}`; });
  if (t === 'history') renderHistory();
}
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
function setCode(c) { $('#visit-code').textContent = c; $('#visit-code').dataset.code = c; }
function reset() { findings = {}; aiTouched = new Set(); current = null; ['#ageMonths', '#weight', '#note'].forEach((s) => { $(s).value = ''; }); $('#sex').value = ''; $('#results').hidden = true; $('#suggestions').hidden = true; $('#extract-status').textContent = ''; setCode(store.nextCode()); renderAssess(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
$('#btn-reset').addEventListener('click', reset);
$('#ageMonths').addEventListener('input', updateHints);

// ---------- Boot ----------
setCode(store.nextCode());
renderAssess();
renderChips();
initAI().then(() => { renderChips(); flushQueue(); }).catch((e) => { console.error(e); aiState.deviceStatus = 'unavailable'; renderChips(); });
setInterval(async () => { if (aiState.deviceStatus === 'downloading') { await refreshDeviceStatus(); renderChips(); } }, 4000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
