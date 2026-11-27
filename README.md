# Ndu — offline IMCI co-pilot for community health workers

**Live app:** https://ndu-triage.pulcher.workers.dev · **License:** Apache-2.0

*Ndu* means "life" in Igbo. It is a web app (Chrome) that helps community health extension workers (CHEWs) in Nigeria assess a sick child aged 2 months up to 5 years with the WHO **Integrated Management of Childhood Illness (IMCI)** chart, even with no network, and then explain the plan to the caregiver in their own language.

## Value proposition

Most under-five deaths in Nigeria come from conditions IMCI was designed for: pneumonia, malaria, diarrhoea and malnutrition. The front line is a CHEW in a primary health centre with a paper chart booklet, patchy electricity, unreliable data and many children to see. Ndu:

- **Never lets AI make the clinical call.** Classification is a deterministic, unit-tested implementation of the WHO IMCI Chart Booklet (2014): danger signs, cough/difficult breathing, diarrhoea and dehydration, fever in a high malaria-risk area, and acute malnutrition (MUAC/oedema/appetite test). Every result shows *why* (the exact signs and cut-offs).
- **Uses AI where it actually saves time:** turning a hurried note in English or Nigerian Pidgin into suggested checklist findings, and turning the classification into plain-language advice a caregiver understands.
- **Is offline-first and private:** visits stay on the device; no names or phone numbers are collected; the app shell is cached by a service worker.

## How Firebase AI Logic is used (hybrid inference)

All AI calls go through the Firebase AI Logic Web SDK (`firebase/ai`) — see [`src/ai.js`](src/ai.js).

| Task | Inference mode | Why |
| --- | --- | --- |
| Note → suggested findings | `PREFER_ON_DEVICE` (Gemini Nano via Chrome's Prompt API), cloud fallback | Patient details stay on the device, it is free, and it works with no signal. Output is constrained by a JSON schema (`responseConstraint` on-device, `responseJsonSchema` in the cloud) and sanitised against an allow-list before it is shown. Nothing is applied until the worker ticks it. |
| Caregiver advice in English | `PREFER_ON_DEVICE`, cloud fallback | Same reasons. |
| Caregiver advice in Pidgin, Hausa, Yoruba, Igbo | `ONLY_IN_CLOUD` | The on-device model targets a small set of languages, so local-language output is routed to a cloud Gemini model. **If the device is offline, the request is queued and sent automatically when the network returns**; where Gemini Nano is ready, English advice is written on-device meanwhile. |

Each answer shows a badge from `response.inferenceSource` (`on_device` / `in_cloud`) so the worker — and judges — can see which engine answered.

Other Firebase products:

- **App Check** (reCAPTCHA Enterprise provider) is started whenever a site key is supplied in the config or Remote Config, and the debug provider can be switched on for local testing. See Setup step 4.
- **Remote Config** can change the cloud model name, the language routing, and the App Check site key without a redeploy. In-code defaults apply when no parameters are set.

When no Firebase project is configured, the app still runs: the SDK is initialised in `ONLY_ON_DEVICE` mode, and the IMCI rules work fully without any AI.

## Setup

### 1. Run locally (no Firebase needed)

Requirements: Node.js 20+ and Chrome desktop 139+ (for on-device inference).

```bash
git clone https://github.com/Chisom-Umeh/ndu-triage.git
cd ndu-triage
npm install
npm test          # IMCI rule tests (node:test)
npm run dev       # http://localhost:5173
```

Without a Firebase config the app runs in on-device-only mode, and the IMCI rules work fully without AI.

### 2. Turn on on-device inference (Gemini Nano in Chrome)

1. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, and restart Chrome.
2. In Ndu, tap **On-device AI: tap to download** in the header. Chrome needs a user gesture to start the first download, which can take several minutes.
3. When the chip says **On-device AI ready**, note extraction and English advice run locally.

### 3. Connect Firebase AI Logic (cloud fallback and local-language advice)

1. In the [Firebase console](https://console.firebase.google.com/), create a project (the Spark plan is enough).
2. Go to **AI Services → AI Logic → Get started** and choose the **Gemini Developer API**. Finish the workflow so the API is enabled.
3. Under **Project settings → General → Your apps**, add a **Web app** and copy its config object.
4. Make the config available to the app:
   - **Local development:** create `public/config.json`:
     ```json
     { "firebase": { "apiKey": "...", "authDomain": "...", "projectId": "...", "appId": "..." } }
     ```
   - **Deployment:** put the same JSON in `deploy/firebase-web-config.json` (see `deploy/firebase-web-config.example.json`). It is served at `/config.json`.

   Firebase web config values are public identifiers, not secrets.

### 4. App Check (optional in code, needed when enforced)

Ndu starts App Check only when a reCAPTCHA Enterprise site key is supplied, either as `recaptchaEnterpriseSiteKey` in the config JSON or as the Remote Config parameter `app_check_site_key`. Without a key it skips App Check.

Firebase enforces App Check for AI Logic by default, so with enforcement on, cloud requests without a valid token are rejected. To set it up:

1. Create a reCAPTCHA Enterprise key for your domain (Google Cloud console → Security → reCAPTCHA).
2. In Firebase, go to **App Check → Apps**, register the web app with the **reCAPTCHA Enterprise** provider and that key, and keep App Check enforced for **Firebase AI Logic**.
3. Add the key to your config: `"recaptchaEnterpriseSiteKey": "..."`.
4. For localhost, add `"appCheckDebug": true` to `public/config.json`, reload, copy the debug token printed in the console, and register it under **App Check → Apps → Manage debug tokens**. Never commit debug tokens.

### 5. Remote Config (optional)

The app reads these parameters, with in-code defaults:

| Parameter | Type | Default |
| --- | --- | --- |
| `cloud_model` | string | `gemini-3.5-flash-lite` |
| `route_local_languages_to_cloud` | boolean | `true` |
| `app_check_site_key` | string | empty |

### 6. Deploy (Cloudflare Workers, free)

```bash
npm run build
node deploy/bundle-worker.mjs        # dist/ -> deploy/worker.js (single Worker module)
npx wrangler deploy deploy/worker.js --name ndu-triage --compatibility-date 2026-11-01 \
  --var FIREBASE_WEB_CONFIG:"$(cat deploy/firebase-web-config.json)"
```

The Worker serves the app and returns `FIREBASE_WEB_CONFIG` at `/config.json`.

## Project structure

```
src/imci.js     deterministic WHO IMCI 2014 rules (no AI)
src/ai.js       Firebase AI Logic hybrid inference, App Check, Remote Config
src/main.js     UI: assessment, breath-count timer, results, referral note, advice, offline queue
src/store.js    local-only visit log, offline queue, CSV export
public/sw.js    offline app shell
test/           node:test suite for the rules
deploy/         Cloudflare Worker bundler
```

## Clinical safety

Ndu is decision support for trained health workers. It does not replace clinical judgement, national guidelines or supervision. It does not give drug doses: every treatment line says "per national protocol". Young infants (under 2 months) and children 5 years and older are out of scope and the app says so. Ear problems, anaemia, measles and HIV/TB assessment modules of IMCI are not yet implemented.

Reference: World Health Organization. *Integrated Management of Childhood Illness: Chart Booklet.* Geneva: WHO; 2014.
