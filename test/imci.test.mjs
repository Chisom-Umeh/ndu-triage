import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, fastBreathingThreshold, dehydrationStatus } from '../src/imci.js';

const v = (ageMonths, findings) => classify({ ageMonths, findings });
const names = (r) => r.classifications.map((c) => c.name);

test('age limits', () => {
  assert.equal(v(1, {}).ok, false);
  assert.equal(v(60, {}).ok, false);
  assert.equal(v(2, { muac: '' }).ok, true);
});
test('fast breathing thresholds by age', () => {
  assert.equal(fastBreathingThreshold(2), 50);
  assert.equal(fastBreathingThreshold(11.9), 50);
  assert.equal(fastBreathingThreshold(12), 40);
  assert.equal(fastBreathingThreshold(59), 40);
});
test('cough: 8 months RR 50 = pneumonia; RR 49 = cough or cold', () => {
  assert.ok(names(v(8, { cough: true, respRate: 50, muac: 130 })).includes('Pneumonia'));
  assert.ok(names(v(8, { cough: true, respRate: 49, muac: 130 })).includes('Cough or cold (no pneumonia)'));
});
test('cough: 24 months RR 40 = pneumonia', () => {
  assert.ok(names(v(24, { cough: true, respRate: 40, muac: 130 })).includes('Pneumonia'));
});
test('cough + danger sign or stridor or low SpO2 = severe', () => {
  for (const f of [{ unableToDrink: true }, { stridor: true }, { spo2: 88 }]) {
    const r = v(24, { cough: true, respRate: 30, muac: 130, ...f });
    assert.ok(names(r).includes('Severe pneumonia or very severe disease'));
    assert.equal(r.overall, 'pink');
  }
});
test('cough with no RR recorded asks for count', () => {
  assert.ok(names(v(24, { cough: true, muac: 130 })).includes('Count breathing before classifying'));
});
test('dehydration needs two signs', () => {
  assert.equal(dehydrationStatus({ sunkenEyes: true }).level, 'none');
  assert.equal(dehydrationStatus({ sunkenEyes: true, restless: true }).level, 'some');
  assert.equal(dehydrationStatus({ sunkenEyes: true, skinPinch: 'very_slow' }).level, 'severe');
  assert.equal(dehydrationStatus({ lethargic: true, drinking: 'poorly' }).level, 'severe');
});
test('persistent diarrhoea and dysentery', () => {
  const r = v(18, { diarrhoea: true, diarrhoeaDays: 15, bloodInStool: true, muac: 130 });
  assert.ok(names(r).includes('Persistent diarrhoea'));
  assert.ok(names(r).includes('Dysentery'));
  const s = v(18, { diarrhoea: true, diarrhoeaDays: 14, restless: true, sunkenEyes: true, muac: 130 });
  assert.ok(names(s).includes('Severe persistent diarrhoea'));
});
test('fever routes on danger signs, stiff neck, RDT', () => {
  assert.ok(names(v(30, { fever: true, stiffNeck: true, muac: 130 })).includes('Very severe febrile disease'));
  assert.ok(names(v(30, { fever: true, rdt: 'positive', muac: 130 })).includes('Malaria'));
  assert.ok(names(v(30, { fever: true, rdt: 'negative', muac: 130 })).includes('Fever: no malaria'));
  assert.ok(names(v(30, { fever: true, muac: 130 })).includes('Do a malaria rapid test'));
  assert.ok(names(v(30, { fever: true, rdt: 'negative', feverDays: 7, muac: 130 })).includes('Fever every day for 7 days or more'));
});
test('nutrition by MUAC, oedema and complications', () => {
  assert.ok(names(v(12, { muac: 114, appetite: 'passed' })).includes('Uncomplicated severe acute malnutrition'));
  assert.ok(names(v(12, { muac: 114, appetite: 'failed' })).includes('Complicated severe acute malnutrition'));
  assert.ok(names(v(12, { muac: 114 })).includes('Do the appetite test'));
  assert.ok(names(v(12, { muac: 115 })).includes('Moderate acute malnutrition'));
  assert.ok(names(v(12, { muac: 124 })).includes('Moderate acute malnutrition'));
  assert.ok(names(v(12, { muac: 125 })).includes('No acute malnutrition'));
  assert.ok(names(v(12, { oedema: true, cough: true, stridor: true })).includes('Complicated severe acute malnutrition'));
  assert.ok(names(v(4, { muac: 100 })).includes('Check weight-for-height'));
});
test('overall takes the most severe colour', () => {
  assert.equal(v(24, { cough: true, respRate: 30, muac: 130 }).overall, 'green');
  assert.equal(v(24, { fever: true, rdt: 'positive', muac: 130 }).overall, 'yellow');
  assert.equal(v(24, { convulsingNow: true, muac: 130 }).overall, 'pink');
});
