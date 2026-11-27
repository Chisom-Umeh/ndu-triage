// Ndu — deterministic IMCI classification engine (child aged 2 months up to 5 years).
// Source: WHO Integrated Management of Childhood Illness (IMCI) Chart Booklet, 2014.
// This module is pure and has no AI in it: the AI layer may *suggest* findings,
// but only a health worker's confirmed findings ever reach these rules.

export const SEVERITY = { PINK: 'pink', YELLOW: 'yellow', GREEN: 'green', GREY: 'grey' };
const RANK = { pink: 3, yellow: 2, green: 1, grey: 0 };

/** Fast-breathing cut-off in breaths per minute for an age in months. */
export function fastBreathingThreshold(ageMonths) {
  if (ageMonths >= 2 && ageMonths < 12) return 50;
  if (ageMonths >= 12 && ageMonths < 60) return 40;
  return null;
}

export function ageCheck(ageMonths) {
  if (ageMonths === null || ageMonths === undefined || Number.isNaN(Number(ageMonths)))
    return { ok: false, message: 'Enter the child\'s age in months.' };
  const a = Number(ageMonths);
  if (a < 2) return { ok: false, message: 'Young infant (under 2 months): use the IMCI "sick young infant" chart. Ndu does not cover this age. If unsure, refer.' };
  if (a >= 60) return { ok: false, message: 'Ndu covers children aged 2 months up to 5 years only.' };
  return { ok: true };
}

export function generalDangerSigns(f) {
  const signs = [];
  if (f.unableToDrink) signs.push('Not able to drink or breastfeed');
  if (f.vomitsEverything) signs.push('Vomits everything');
  if (f.convulsionsHistory) signs.push('Convulsions during this illness');
  if (f.lethargic) signs.push('Lethargic or unconscious');
  if (f.convulsingNow) signs.push('Convulsing now');
  return signs;
}

function cls(module, severity, name, reasons, actions) {
  return { module, severity, name, reasons, actions };
}

export function classifyCough(f, ageMonths, dangers) {
  if (!f.cough) return [];
  const out = [];
  const threshold = fastBreathingThreshold(ageMonths);
  const rr = f.respRate === '' || f.respRate === undefined || f.respRate === null ? null : Number(f.respRate);
  const fast = rr !== null && threshold !== null && rr >= threshold;
  const spo2 = f.spo2 === '' || f.spo2 === undefined || f.spo2 === null ? null : Number(f.spo2);
  const severeReasons = [];
  if (dangers.length) severeReasons.push('General danger sign present');
  if (f.stridor) severeReasons.push('Stridor in a calm child');
  if (spo2 !== null && spo2 < 90) severeReasons.push(`Oxygen saturation ${spo2}% (below 90%)`);
  if (severeReasons.length) {
    out.push(cls('Cough or difficult breathing', SEVERITY.PINK, 'Severe pneumonia or very severe disease', severeReasons, [
      'Give the first dose of an appropriate antibiotic per national protocol',
      'Refer URGENTLY to hospital',
    ]));
  } else if (f.chestIndrawing || fast) {
    const r = [];
    if (f.chestIndrawing) r.push('Chest indrawing');
    if (fast) r.push(`Fast breathing: ${rr}/min (cut-off ${threshold}/min for this age)`);
    const actions = [
      'Give oral amoxicillin per national protocol',
      'Soothe the throat and relieve the cough with a safe remedy',
      'Advise the caregiver when to return immediately',
      'Follow up in 3 days',
    ];
    if (f.chestIndrawing && f.hivPositive) {
      out.push(cls('Cough or difficult breathing', SEVERITY.PINK, 'Pneumonia with chest indrawing in an HIV-exposed or HIV-infected child', r, [
        'Give the first dose of an appropriate antibiotic per national protocol', 'Refer to hospital']));
    } else {
      out.push(cls('Cough or difficult breathing', SEVERITY.YELLOW, 'Pneumonia', r, actions));
    }
  } else {
    if (rr === null) {
      out.push(cls('Cough or difficult breathing', SEVERITY.GREY, 'Count breathing before classifying', ['Respiratory rate not recorded'], ['Count breaths for one full minute while the child is calm (use the timer)']));
    } else {
      const actions = ['Soothe the throat and relieve the cough with a safe remedy', 'Advise the caregiver when to return immediately', 'Follow up in 5 days if not improving'];
      if (Number(f.coughDays) > 14) actions.push('Cough for more than 14 days: refer for assessment (TB, asthma, other causes)');
      out.push(cls('Cough or difficult breathing', SEVERITY.GREEN, 'Cough or cold (no pneumonia)', [`Breathing ${rr}/min, below the ${threshold}/min cut-off; no chest indrawing`], actions));
    }
  }
  return out;
}

export function dehydrationStatus(f) {
  const severe = [];
  if (f.lethargic) severe.push('Lethargic or unconscious');
  if (f.sunkenEyes) severe.push('Sunken eyes');
  if (f.drinking === 'poorly') severe.push('Not able to drink or drinking poorly');
  if (f.skinPinch === 'very_slow') severe.push('Skin pinch goes back very slowly');
  if (severe.length >= 2) return { level: 'severe', reasons: severe };
  const some = [];
  if (f.restless) some.push('Restless, irritable');
  if (f.sunkenEyes) some.push('Sunken eyes');
  if (f.drinking === 'eagerly') some.push('Drinks eagerly, thirsty');
  if (f.skinPinch === 'slow' || f.skinPinch === 'very_slow') some.push('Skin pinch goes back slowly');
  if (some.length >= 2) return { level: 'some', reasons: some };
  return { level: 'none', reasons: ['Not enough signs to classify as some or severe dehydration'] };
}

export function classifyDiarrhoea(f, otherSevere) {
  if (!f.diarrhoea) return [];
  const out = [];
  const d = dehydrationStatus(f);
  const M = 'Diarrhoea';
  if (d.level === 'severe') {
    out.push(cls(M, SEVERITY.PINK, 'Severe dehydration', d.reasons, otherSevere
      ? ['Refer URGENTLY to hospital, with the caregiver giving frequent sips of ORS on the way', 'Advise to continue breastfeeding']
      : ['Give fluid for severe dehydration (Plan C) if trained and able; otherwise refer URGENTLY', 'Give frequent sips of ORS on the way if referring']));
  } else if (d.level === 'some') {
    out.push(cls(M, SEVERITY.YELLOW, 'Some dehydration', d.reasons, ['Give fluid, zinc and food for some dehydration (Plan B)', 'Advise the caregiver when to return immediately', 'Follow up in 5 days if not improving']));
  } else {
    out.push(cls(M, SEVERITY.GREEN, 'No dehydration', d.reasons, ['Give fluid, zinc and food to treat diarrhoea at home (Plan A)', 'Advise the caregiver when to return immediately', 'Follow up in 5 days if not improving']));
  }
  if (Number(f.diarrhoeaDays) >= 14) {
    if (d.level !== 'none') out.push(cls(M, SEVERITY.PINK, 'Severe persistent diarrhoea', [`Diarrhoea for ${f.diarrhoeaDays} days with dehydration`], ['Treat dehydration before referral unless the child has another severe classification', 'Refer to hospital']));
    else out.push(cls(M, SEVERITY.YELLOW, 'Persistent diarrhoea', [`Diarrhoea for ${f.diarrhoeaDays} days, no dehydration`], ['Advise the caregiver on feeding a child with persistent diarrhoea', 'Give multivitamins, minerals and zinc per protocol', 'Follow up in 5 days']));
  }
  if (f.bloodInStool) out.push(cls(M, SEVERITY.YELLOW, 'Dysentery', ['Blood in the stool'], ['Give an oral antibiotic for dysentery per national protocol', 'Follow up in 3 days']));
  return out;
}

export function classifyFever(f, dangers) {
  if (!f.fever) return [];
  const M = 'Fever (high malaria risk area)';
  const severe = [];
  if (dangers.length) severe.push('General danger sign present');
  if (f.stiffNeck) severe.push('Stiff neck');
  const out = [];
  if (severe.length) {
    out.push(cls(M, SEVERITY.PINK, 'Very severe febrile disease', severe, [
      'Give the first dose of injectable or rectal antimalarial per national protocol',
      'Give the first dose of an appropriate antibiotic per national protocol',
      'Treat the child to prevent low blood sugar',
      'Give one dose of paracetamol for high fever (38.5°C or above)',
      'Refer URGENTLY to hospital',
    ]));
  } else if (f.rdt === 'positive') {
    out.push(cls(M, SEVERITY.YELLOW, 'Malaria', ['Malaria rapid test positive'], ['Give a recommended oral antimalarial (ACT) per national protocol', 'Give paracetamol for high fever (38.5°C or above)', 'Advise the caregiver when to return immediately', 'Follow up in 3 days if fever persists']));
  } else if (f.rdt === 'negative') {
    out.push(cls(M, SEVERITY.GREEN, 'Fever: no malaria', ['Malaria rapid test negative'], ['Look for and treat other causes of fever', 'Give paracetamol for high fever (38.5°C or above)', 'Advise the caregiver when to return immediately', 'Follow up in 3 days if fever persists']));
  } else {
    out.push(cls(M, SEVERITY.GREY, 'Do a malaria rapid test', ['No danger sign or stiff neck; test result not recorded'], ['Do a malaria rapid diagnostic test (RDT), then record the result']));
  }
  if (Number(f.feverDays) >= 7) out.push(cls(M, SEVERITY.PINK, 'Fever every day for 7 days or more', [`Fever for ${f.feverDays} days`], ['Refer for assessment']));
  return out;
}

export function classifyNutrition(f, ageMonths, hasOtherPink) {
  const M = 'Acute malnutrition';
  const muac = f.muac === '' || f.muac === undefined || f.muac === null ? null : Number(f.muac);
  const muacValid = muac !== null && ageMonths >= 6;
  const sam = [];
  if (f.oedema) sam.push('Oedema of both feet');
  if (muacValid && muac < 115) sam.push(`MUAC ${muac} mm (below 115 mm)`);
  if (sam.length) {
    const complicated = hasOtherPink || (ageMonths >= 6 && f.appetite === 'failed');
    if (complicated) {
      const r = [...sam];
      if (hasOtherPink) r.push('Medical complication (another urgent classification)');
      if (f.appetite === 'failed') r.push('Failed appetite test');
      return [cls(M, SEVERITY.PINK, 'Complicated severe acute malnutrition', r, ['Give the first dose of an appropriate antibiotic per national protocol', 'Treat the child to prevent low blood sugar', 'Keep the child warm', 'Refer URGENTLY to hospital'])];
    }
    if (ageMonths >= 6 && f.appetite !== 'passed') {
      return [cls(M, SEVERITY.GREY, 'Do the appetite test', sam, ['Offer ready-to-use therapeutic food (RUTF) and record if the child eats it (passed) or not (failed)'])];
    }
    return [cls(M, SEVERITY.YELLOW, 'Uncomplicated severe acute malnutrition', sam, ['Give oral antibiotic per protocol', 'Give ready-to-use therapeutic food (RUTF) through the outpatient programme', 'Counsel the caregiver on feeding', 'Follow up in 7 days'])];
  }
  if (muacValid && muac < 125) return [cls(M, SEVERITY.YELLOW, 'Moderate acute malnutrition', [`MUAC ${muac} mm (115 to 124 mm)`], ['Assess the child\'s feeding and counsel the caregiver', 'Follow up in 30 days'])];
  if (muacValid) return [cls(M, SEVERITY.GREEN, 'No acute malnutrition', [`MUAC ${muac} mm (125 mm or more)`, 'No oedema of both feet'], ['If the child is under 2 years, assess feeding and counsel the caregiver'])];
  if (ageMonths < 6) return [cls(M, SEVERITY.GREY, 'Check weight-for-height', ['MUAC is not used under 6 months'], ['Check weight-for-length/height or look for visible severe wasting'])];
  return [cls(M, SEVERITY.GREY, 'Measure MUAC', ['MUAC not recorded'], ['Measure mid-upper arm circumference with the coloured tape'])];
}

/** Classify a full visit. Returns { ok, message?, dangers, classifications, overall } */
export function classify(visit) {
  const age = Number(visit.ageMonths);
  const ac = ageCheck(visit.ageMonths);
  if (!ac.ok) return { ok: false, message: ac.message, dangers: [], classifications: [], overall: null };
  const f = visit.findings || {};
  const dangers = generalDangerSigns(f);
  const list = [];
  if (dangers.length) list.push(cls('General danger signs', SEVERITY.PINK, 'General danger sign present', dangers, ['Complete the assessment quickly', 'Give urgent pre-referral treatment as listed below', 'Refer URGENTLY to hospital']));
  list.push(...classifyCough(f, age, dangers));
  list.push(...classifyFever(f, dangers));
  const pinkSoFar = list.some((c) => c.severity === SEVERITY.PINK);
  list.push(...classifyDiarrhoea(f, pinkSoFar));
  const pinkBeforeNutrition = list.some((c) => c.severity === SEVERITY.PINK);
  list.push(...classifyNutrition(f, age, pinkBeforeNutrition));
  const overall = list.reduce((m, c) => (RANK[c.severity] > RANK[m] ? c.severity : m), SEVERITY.GREEN);
  return { ok: true, dangers, classifications: list, overall, needsReferral: overall === SEVERITY.PINK };
}

export const OVERALL_LABEL = {
  pink: 'Urgent referral',
  yellow: 'Treat and follow up',
  green: 'Home care',
  grey: 'Assessment incomplete',
};
