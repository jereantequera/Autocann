/**
 * Tests for the panel's Última hora strip (static/js/lasthour.js).
 *
 * They pin which samples make the hour, what the strip says about them and
 * how a hole in the data shows in the line.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    RANGES, changeText, chartHtml, chartModel, hourRows, hourSummary, inRangeText, nearestPoint, pointText,
    rangeTitle, renderHourHtml,
} from '../../autocann/web/static/js/lasthour.js';

const T0 = 1_780_000_000;
const MIN = 60;

function row(minute, temperature, humidity, leafVpd) {
    return { timestamp: T0 + minute * MIN, temperature, humidity, vpd: leafVpd + 0.1, leaf_vpd: leafVpd };
}

const band = { kind: 'vpd', vpd_min: 0.8, vpd_max: 1.2, points: [] };

test('the hour is the samples up to an hour before the newest, oldest first', () => {
    const rows = [row(30, 25, 60, 1), row(-40, 24, 55, 1), row(0, 24.5, 58, 1)];
    const hour = hourRows(rows, null);
    assert.deepEqual(hour.map(r => r.timestamp), [T0, T0 + 30 * MIN]);
});

test('the live reading closes the line, unless it is not newer than the last sample', () => {
    const rows = [row(0, 24, 60, 1), row(5, 24.2, 61, 1)];
    assert.equal(hourRows(rows, row(6, 24.4, 62, 1)).length, 3);
    assert.equal(hourRows(rows, row(5, 24.4, 62, 1)).length, 2);
});

test('gap markers from the API carry no readings and drop out', () => {
    const rows = [row(0, 24, 60, 1), { timestamp: T0 + 300, gap: true }, row(10, 24, 60, 1)];
    assert.equal(hourRows(rows, null).length, 2);
});

test('the summary has min, max, average, the move, and the time in band', () => {
    const rows = [row(0, 24, 60, 0.9), row(5, 25, 58, 1.1), row(10, 26, 50, 1.4)];
    const summary = hourSummary(rows, band);
    assert.equal(summary.temperature.min, 24);
    assert.equal(summary.temperature.max, 26);
    assert.equal(summary.temperature.avg, 25);
    assert.equal(summary.temperature.change, 2);
    assert.equal(summary.minutes, 10);
    assert.deepEqual(summary.inRange, { inRange: 2, total: 3, percent: 67 });
    assert.equal(inRangeText(summary), 'En rango 67 % del tiempo · 2 de 3 lecturas');
});

test('a humidity band judges the humidity, not the VPD', () => {
    const rhBand = { kind: 'humidity', points: [{ temperature: 18, humidity_low: 55, humidity_high: 65 }] };
    const rows = [row(0, 24, 60, 3), row(5, 24, 70, 3)];
    assert.deepEqual(hourSummary(rows, rhBand).inRange, { inRange: 1, total: 2, percent: 50 });
});

test('without a band the strip says it cannot judge, rather than 0 %', () => {
    const summary = hourSummary([row(0, 24, 60, 1)], null);
    assert.equal(summary.inRange.percent, null);
    assert.equal(inRangeText(summary), 'Sin banda para comparar');
});

test('a move within the sensor noise reads as steady', () => {
    assert.equal(changeText({ change: 0.2 }, 'temperature'), 'estable');
    assert.equal(changeText({ change: 0.8 }, 'temperature'), 'subió 0,8\u00a0°C');
    assert.equal(changeText({ change: -3 }, 'humidity'), 'bajó 3\u00a0%');
});

test('a hole of more than two samples breaks the line', () => {
    const rows = [row(0, 24, 60, 1), row(5, 24, 60, 1), row(30, 25, 60, 1), row(35, 25, 60, 1)];
    const html = chartHtml(chartModel(rows, 'temperature'), 'temperature');
    assert.equal(html.match(/<polyline/g).length, 2);
});

test('the scale is rounded out to whole steps, so the axis has numbers worth reading', () => {
    // 27,63 – 28,91 rounds out to 27,5 – 29,5: four half-degree steps, 28,5 in the middle.
    const model = chartModel([row(0, 27.63, 72, 0.54), row(5, 28.91, 78, 0.75)], 'temperature');
    assert.equal(model.lo, 27.5);
    assert.equal(model.hi, 29.5);
    const html = chartHtml(model, 'temperature');
    assert.match(html, />29,5</);
    assert.match(html, />28,5</);
    assert.match(html, />27,5</);
});

test('the band widens the scale so it is always in view', () => {
    const model = chartModel([row(0, 24, 74, 0.6), row(5, 24, 76, 0.7)], 'vpd', [0.8, 1.2]);
    assert.ok(model.hi >= 1.2);
    assert.ok(model.band.top < model.band.bottom);
});

test('time runs across the hour and ends at "ahora"', () => {
    const model = chartModel([row(0, 24, 60, 1), row(30, 24, 60, 1), row(60, 24, 60, 1)], 'temperature');
    assert.deepEqual(model.points.map(p => p.x), [0, 50, 100]);
    assert.match(chartHtml(model, 'temperature'), /<span>ahora<\/span>/);
});

test('the pointer picks the closest sample, and the tooltip says when and how much', () => {
    const model = chartModel([row(0, 24, 60, 1), row(30, 25.5, 60, 1), row(60, 24, 60, 1)], 'temperature');
    const point = nearestPoint(model, 45);
    assert.equal(point.v, 25.5);
    assert.match(pointText(point, 'temperature'), /^\d\d:\d\d · 25,5\u00a0°C$/);
});

test('no samples is said in words, not drawn as an empty plot', () => {
    assert.match(renderHourHtml([], band, null), /Sin lecturas en la última hora/);
});

test('the strip shows the three averages', () => {
    const html = renderHourHtml([row(0, 24, 60, 1), row(5, 26, 62, 1.2)], band, [55, 65]);
    assert.match(html, /Temperatura/);
    assert.match(html, />25,0<span/);
    assert.match(html, />61<span/);
    assert.match(html, />1,10<span/);
    assert.match(html, /mín 24,0<\/span> · <span class="panel-hour__nowrap">máx 26,0/);
    assert.match(html, /máx 26,0<\/span> · <span class="panel-hour__nowrap">subió 2,0\u00a0°C/);
    assert.match(html, /objetivo 55 – 65\u00a0%/);
});

test('the chips are 1, 2, 4, 6 and 12 hours, and the heading follows them', () => {
    assert.deepEqual(RANGES, [1, 2, 4, 6, 12]);
    assert.equal(rangeTitle(1), 'Última hora');
    assert.equal(rangeTitle(4), 'Últimas 4 horas');
});

test('a wider range keeps older samples and spreads them across the plot', () => {
    const rows = [row(-200, 24, 60, 1), row(-100, 24, 60, 1), row(0, 24, 60, 1)];
    const fourHours = 4 * 60 * 60 * 1000;
    assert.equal(hourRows(rows, null).length, 1);
    assert.equal(hourRows(rows, null, fourHours).length, 3);
    const model = chartModel(hourRows(rows, null, fourHours), 'temperature', null, fourHours);
    assert.deepEqual(model.points.map(p => p.x), [16.7, 58.3, 100]);
});

test('the empty state names the range that came back empty', () => {
    assert.match(renderHourHtml([], null, null, 6), /Sin lecturas en las últimas 6 horas/);
});
