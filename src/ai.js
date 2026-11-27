// Ndu AI layer — Firebase AI Logic hybrid inference.
// Rule: the AI never classifies. It (1) turns a health worker's free-text note into
// *suggested* findings that a human must confirm, and (2) writes caregiver advice
// from classifications the deterministic IMCI engine already produced.
import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from 'firebase/ai';
import { getRemoteConfig, fetchAndActivate, getValue } from 'firebase/remote-config';

const PLACEHOLDER = { apiKey: 'on-device-only', projectId: 'ndu-on-device', appId: '1:0:web:0' };

export const state = {
  cloudConfigured: false,
  deviceStatus: 'unknown', // unavailable | downloadable | downloading | available | unknown
  deviceReady: false,
  cloudModel: 'gemini-3.5-flash-lite',
  routeLocalLanguagesToCloud: true,
  appCheck: false,
};

let app, ai, extractModel, adviceDeviceModel, adviceCloudModel;

export const FINDING_KEYS = {
  unableToDrink: 'boolean', vomitsEverything: 'boolean', convulsionsHistory: 'boolean', lethargic: 'boolean', convulsingNow: 'boolean',
  cough: 'boolean', coughDays: 'number', respRate: 'number', chestIndrawing: 'boolean', stridor: 'boolean',
  diarrhoea: 'boolean', diarrhoeaDays: 'number', bloodInStool: 'boolean', restless: 'boolean', sunkenEyes: 'boolean',
  fever: 'boolean', feverDays: 'number', stiffNeck: 'boolean', oedema: 'boolean', muac: 'number', ageMonths: 'number',
};

// Every key is required but nullable: the model must consider each sign and return null when the note is silent.
const EXTRACT_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(Object.entries(FINDING_KEYS).map(([k, t]) => [k, { type: [t === 'boolean' ? 'boolean' : 'number', 'null'] }])),
  required: Object.keys(FINDING_KEYS),
};

const EXTRACT_SYSTEM = `You help a Nigerian community health worker fill an IMCI (WHO Integrated Management of Childhood Illness) form.
Read the worker's note (English or Nigerian Pidgin) and return ONLY a JSON object with every key below.
Never guess. Use null for any key the note does not clearly mention. Use true only when a sign is clearly present, false only when clearly absent.
Keys: unableToDrink (cannot drink or breastfeed), vomitsEverything, convulsionsHistory (fits/convulsions during this illness), lethargic (abnormally sleepy or unconscious), convulsingNow,
cough, coughDays, respRate (breaths per minute, only if a number is given), chestIndrawing, stridor,
diarrhoea (loose stools, "running stomach", "purging"), diarrhoeaDays, bloodInStool, restless (irritable), sunkenEyes,
fever ("hot body", "high temperature"), feverDays, stiffNeck, oedema (swelling of both feet), muac (mid-upper arm circumference in mm; convert cm to mm), ageMonths (convert years to months).
Fill EVERY key the note supports, not just one; use null for the rest.
Example note: "Pikin na 2 years, hot body 3 days, dey cough, breathing 44 per minute, running stomach 2 days with blood, MUAC 12.1 cm"
Example output (keys not shown are null): {"ageMonths":24,"fever":true,"feverDays":3,"cough":true,"respRate":44,"diarrhoea":true,"diarrhoeaDays":2,"bloodInStool":true,"muac":121}`;

export async function initAI() {
  let cfg = null;
  try {
    const r = await fetch('/config.json', { cache: 'no-store' });
    if (r.ok) cfg = await r.json();
  } catch { /* offline: use cached or none */ }
  if (!cfg) { try { cfg = JSON.parse(localStorage.getItem('ndu.config') || 'null'); } catch { cfg = null; } }
  if (cfg && cfg.firebase && cfg.firebase.apiKey) {
    localStorage.setItem('ndu.config', JSON.stringify(cfg));
    app = initializeApp(cfg.firebase);
    state.cloudConfigured = true;
    // Remote Config first (it does not need App Check), so a site key can be delivered there too.
    let rcSiteKey = '';
    try {
      const rc = getRemoteConfig(app);
      rc.settings.minimumFetchIntervalMillis = 3600000;
      rc.defaultConfig = { cloud_model: state.cloudModel, route_local_languages_to_cloud: true, app_check_site_key: '' };
      await Promise.race([fetchAndActivate(rc), new Promise((r) => setTimeout(r, 2500))]);
      state.cloudModel = getValue(rc, 'cloud_model').asString() || state.cloudModel;
      state.routeLocalLanguagesToCloud = getValue(rc, 'route_local_languages_to_cloud').asBoolean();
      rcSiteKey = getValue(rc, 'app_check_site_key').asString();
    } catch { /* Remote Config is optional */ }
    // App Check is optional until a reCAPTCHA Enterprise site key exists (config.json or Remote Config).
    // Once Firebase enforces App Check for AI Logic, a site key is required for cloud calls.
    const siteKey = cfg.recaptchaEnterpriseSiteKey || rcSiteKey;
    if (cfg.appCheckDebug) self.FIREBASE_APPCHECK_DEBUG_TOKEN = cfg.appCheckDebug === true ? true : cfg.appCheckDebug;
    if (siteKey) {
      initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
      state.appCheck = true;
    }
  } else {
    // No Firebase project configured: the SDK still runs Gemini Nano on-device through the Prompt API.
    app = initializeApp(PLACEHOLDER);
  }
  ai = getAI(app, { backend: new GoogleAIBackend() });
  const extractMode = state.cloudConfigured ? InferenceMode.PREFER_ON_DEVICE : InferenceMode.ONLY_ON_DEVICE;
  extractModel = getGenerativeModel(ai, {
    mode: extractMode,
    onDeviceParams: {
      createOptions: { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }], initialPrompts: [{ role: 'system', content: [{ type: 'text', value: EXTRACT_SYSTEM }] }] },
      promptOptions: { responseConstraint: EXTRACT_SCHEMA },
    },
    inCloudParams: { model: state.cloudModel, systemInstruction: EXTRACT_SYSTEM, generationConfig: { responseMimeType: 'application/json', responseJsonSchema: EXTRACT_SCHEMA, temperature: 0 } },
  });
  adviceDeviceModel = getGenerativeModel(ai, {
    mode: extractMode,
    onDeviceParams: { createOptions: { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] } },
    inCloudParams: { model: state.cloudModel, generationConfig: { temperature: 0.3 } },
  });
  if (state.cloudConfigured) {
    adviceCloudModel = getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: { model: state.cloudModel, generationConfig: { temperature: 0.3 } } });
  }
  await refreshDeviceStatus();
  return state;
}

export async function refreshDeviceStatus() {
  try {
    if (typeof LanguageModel === 'undefined') { state.deviceStatus = 'unavailable'; return state.deviceStatus; }
    state.deviceStatus = await LanguageModel.availability({ expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] });
    if (state.deviceStatus === 'available') state.deviceReady = true;
  } catch { state.deviceStatus = 'unavailable'; }
  return state.deviceStatus;
}

/** Must be called from a click. Downloads Gemini Nano if needed. */
export async function prepareDeviceModel(onProgress) {
  await extractModel.initializeDeviceModel(onProgress);
  await adviceDeviceModel.initializeDeviceModel();
  state.deviceReady = true;
  await refreshDeviceStatus();
}

function sanitizeFindings(raw) {
  const out = {};
  for (const [k, t] of Object.entries(FINDING_KEYS)) {
    if (!(k in raw)) continue;
    const v = raw[k];
    if (t === 'boolean' && typeof v === 'boolean') out[k] = v;
    if (t === 'number' && typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1000) out[k] = Math.round(v * 10) / 10;
  }
  return out;
}

function parseJSON(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('The model did not return JSON.');
  return JSON.parse(m[0]);
}

/** Free-text note -> suggested findings (never applied without human confirmation). */
export async function extractFindings(note) {
  const result = await extractModel.generateContent(`Health worker's note:\n"""${note.slice(0, 2000)}"""\nReturn the JSON object now.`);
  const text = result.response.text();
  return { findings: sanitizeFindings(parseJSON(text)), source: result.response.inferenceSource || 'unknown' };
}

export const LANGUAGES = {
  en: 'English', pcm: 'Nigerian Pidgin', ha: 'Hausa', yo: 'Yoruba', ig: 'Igbo',
};

function advicePrompt(visit, result, lang) {
  const lines = result.classifications.map((c) => `- ${c.name} (${c.severity}): actions: ${c.actions.join('; ')}`).join('\n');
  return `You are helping a community health worker in Nigeria explain a sick child's visit to the caregiver.
Write in ${LANGUAGES[lang]}, at a primary-school reading level, warm and respectful, in short lines a worker can read aloud.
Write EVERYTHING in ${LANGUAGES[lang]}, including the list of reasons to come back. Translate every action into that language, keeping its meaning; do not drop any. If several follow-up days are listed, say the earliest one once. Translate 'safe remedy' as a safe home remedy such as warm drinks or breastfeeding, never herbs or traditional medicine. Say only what the classifications say; do not add facts about the child. Use ONLY the classifications and actions below. Do not add any diagnosis, drug name, or dose that is not listed. Do not contradict a referral.
Do not state the child's age.
Classifications:
${lines}
Structure:
1. What we found (one or two sentences).
2. What to do now (numbered steps, from the actions).
3. Come back IMMEDIATELY if the child: cannot drink or breastfeed, becomes sicker, develops fever, has fast or difficult breathing, or has blood in the stool.
4. One sentence of encouragement.
Under 170 words. No markdown headings.`;
}

/**
 * Caregiver advice with language-aware routing:
 *  - English: on-device first (private, free, offline), cloud fallback.
 *  - Pidgin / Hausa / Yoruba / Igbo: cloud (Gemini Nano does not target these languages);
 *    if offline, the caller queues the request and shows English on-device advice now.
 */
export async function caregiverAdvice(visit, result, lang) {
  const prompt = advicePrompt(visit, result, lang);
  const useCloud = lang !== 'en' && state.routeLocalLanguagesToCloud;
  if (useCloud) {
    if (!adviceCloudModel) throw Object.assign(new Error('Cloud is not configured for local-language advice.'), { code: 'no-cloud' });
    if (!navigator.onLine) throw Object.assign(new Error('Offline: queued for when the network returns.'), { code: 'offline' });
    const r = await adviceCloudModel.generateContent(prompt);
    return { text: r.response.text().trim(), source: r.response.inferenceSource || 'in_cloud', lang };
  }
  const r = await adviceDeviceModel.generateContent(prompt);
  return { text: r.response.text().trim(), source: r.response.inferenceSource || 'unknown', lang };
}
