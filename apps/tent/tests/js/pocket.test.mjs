import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    ageNote, daysSince, dayWord, doseLine, isoDate, itemsFor, lastWatering, planLine, verdict,
} from '../../autocann/web/static/js/pocket-format.js';

const NOW = new Date(2027, 0, 10, 12, 0, 0);

test('verdict says how far above the band the tent is', () => {
    const v = verdict({ humidity: 64.3, humidity_band: [46.8, 55.8] });
    assert.equal(v.tone, 'warn');
    assert.equal(v.text, 'Húmeda: 8,5 puntos arriba');
});

test('verdict is in range inside the band and within half a point of it', () => {
    assert.equal(verdict({ humidity: 50, humidity_band: [46.8, 55.8] }).tone, 'ok');
    assert.equal(verdict({ humidity: 56.2, humidity_band: [46.8, 55.8] }).tone, 'ok');
});

test('verdict says dry below the band, and admits having no data', () => {
    assert.equal(verdict({ humidity: 40, humidity_band: [46.8, 55.8] }).text, 'Seca: 6,8 puntos abajo');
    assert.equal(verdict(null).tone, 'idle');
});

test('a fresh reading gets no caption, a stale one says how old', () => {
    const t = NOW.getTime() / 1000;
    assert.equal(ageNote({ timestamp: t - 5 }, t), '');
    assert.match(ageNote({ timestamp: t - 600 }, t), /hace 10 min/);
});

test('dates are local calendar days', () => {
    assert.equal(isoDate(NOW), '2027-01-10');
    assert.equal(isoDate(NOW, 1), '2027-01-09');
    assert.equal(isoDate(new Date(2027, 0, 1, 0, 30), 1), '2026-12-31');
    assert.equal(daysSince('2027-01-07', NOW), 3);
    assert.equal(dayWord('2027-01-10', NOW), 'hoy');
    assert.equal(dayWord('2027-01-09', NOW), 'ayer');
    assert.match(dayWord('2027-01-07', NOW), /^hace 3 días \(el /);
});

test('the last watering, or the nudge when there is none', () => {
    assert.equal(lastWatering([], NOW), 'Todavía no anotaste ningún riego en este cultivo.');
    const text = lastWatering([{ date: '2027-01-09', litres: 10, items: [{}, {}], ph: 6.2, ec: null }], NOW);
    assert.equal(text, 'Último riego: ayer · 10 L con 2 productos · pH 6,2');
});

test('plan line, dose line and the items stored', () => {
    const today = { week: 1, weeks_in_stage: 8, water_only: null,
        items: [{ product_id: 1, name: 'Grow', unit: 'ml/L', dose: 4 }] };
    assert.equal(planLine(today), 'Esta semana (1 de 8) el plan lleva 1 producto.');
    assert.equal(planLine({ ...today, water_only: 'flush' }), 'Esta semana el plan dice sólo agua.');
    assert.equal(doseLine(today.items[0], 2.5), '4 ml/L → 10 ml');
    assert.deepEqual(itemsFor('plan', today), [
        { product_id: 1, name: 'Grow', unit: 'ml/L', dose: 4, on_plan: true },
    ]);
    assert.deepEqual(itemsFor('water', today), []);
    assert.deepEqual(itemsFor('plan', { ...today, water_only: 'flush' }), []);
});

import { confirmBody, entrySummary, shortDate } from '../../autocann/web/static/js/pocket-format.js';

test('projected waterings are named by their day', () => {
    assert.equal(shortDate('2027-01-10', NOW), 'Hoy, domingo 10');
    assert.equal(shortDate('2027-01-11', NOW), 'Mañana, lunes 11');
    assert.equal(shortDate('2027-01-09', NOW), 'Ayer, sábado 9');
    assert.equal(shortDate('2027-01-15', NOW), 'Viernes 15');
});

test('a projected watering is summarised and confirmed as planned', () => {
    const entry = { date: '2027-01-12', litres: 10, stage: 'flowering', week: 2, water_only: null,
        items: [{ product_id: 1, name: 'Grow', unit: 'ml/L', dose: 4, total: 40 }] };
    assert.equal(entrySummary(entry, { flowering: 'Floración' }), '10 L · semana 2 de floración · 1 producto');
    assert.equal(entrySummary({ ...entry, items: [], water_only: 'flush' }), '10 L · semana 2 de flowering · sólo agua (lavado)');
    assert.deepEqual(confirmBody(entry), {
        litres: 10, date: '2027-01-12', notes: '',
        items: [{ product_id: 1, name: 'Grow', unit: 'ml/L', dose: 4, on_plan: true }],
    });
});

import { absoluteHumidity, outsideNote, signedDiff } from '../../autocann/web/static/js/pocket-format.js';

test('absolute humidity matches the textbook value', () => {
    // 25 °C at 50 % holds about 11.5 g/m³.
    assert.ok(Math.abs(absoluteHumidity(25, 50) - 11.5) < 0.1);
});

test('the inside is compared with the outside, signed from the inside', () => {
    assert.equal(signedDiff(66, 54.2, ' pts'), 'adentro +11,8 pts');
    assert.equal(signedDiff(25.7, 25.8, ' °C'), 'adentro −0,1 °C');
    assert.equal(signedDiff(25, 25, ' °C'), 'igual que adentro');
    assert.equal(signedDiff(25, null, ' °C'), '');
});

test('the note says whether room air can dry the tent', () => {
    const drier = outsideNote({ temperature: 25.7, humidity: 66, outside_temperature: 25.8, outside_humidity: 54.2 });
    assert.match(drier, /^El aire de afuera tiene menos agua \(13,1 contra 15,8 g\/m³ adentro\): sacar aire/);
    const wetter = outsideNote({ temperature: 24, humidity: 55, outside_temperature: 27, outside_humidity: 80 });
    assert.match(wetter, /más agua .*ventilar no baja la humedad/);
    const tie = outsideNote({ temperature: 25, humidity: 60, outside_temperature: 25, outside_humidity: 62 });
    assert.match(tie, /casi la misma agua/);
    assert.equal(outsideNote({ temperature: 25, humidity: 60 }), 'Sin datos del sensor de afuera.');
});
