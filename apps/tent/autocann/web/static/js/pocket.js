/**
 * The phone view: reads the same JSON API as the dashboard and says it in
 * sentences. Refreshes every 30 s while visible, and at once on coming back
 * to the tab, which is when a phone page is actually looked at.
 */

import {
    ageNote, compactDate, doing, fmt, fmtVpd, lastWatering, outsideNote, planLine, signedDiff,
    verdict, wateringSummary,
} from './pocket-format.js';
import { sparkline } from './pocket-spark.js';
import { setupWatering } from './pocket-water.js';
import { renderPlan, setStageNames, setupPlan } from './pocket-plan.js';

const $ = id => document.getElementById(id);
const REFRESH_MS = 30000;
const STAGE_NAMES = {};

let feedingToday = null;
let current = null;

async function getJSON(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (response.status === 401) {
        // Behind the PIN: the dashboard owns the login page.
        window.location.href = '/';
        throw new Error('login');
    }
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
}

const quietly = promise => promise.catch(() => null);

function setText(id, text) {
    const node = $(id);
    if (node) node.textContent = text || '';
}

const known = v => v !== null && v !== undefined;

/** A number with its unit in a smaller span, so "23,8 °C" never wraps apart. */
function setReading(id, value, unit, format = fmt) {
    const node = $(id);
    if (!node) return;
    const small = document.createElement('small');
    small.className = 'pk-unit';
    small.textContent = unit;
    node.replaceChildren(format(value), small);
}

function renderNow() {
    const v = verdict(current);
    const box = $('pk-verdict');
    box.textContent = v.text;
    box.dataset.tone = v.tone;
    setText('pk-doing', doing(current));
    setText('pk-age', ageNote(current, Date.now() / 1000));
    if (!current || current.humidity === undefined) return;

    const band = current.humidity_band || [];
    setReading('pk-rh', current.humidity, '%');
    setText('pk-rh-band', band.length ? `objetivo ${fmt(band[0])}–${fmt(band[1])} %` : '');
    setReading('pk-t', current.temperature, '°C');
    renderOutside();
    setReading('pk-vpd', current.leaf_vpd, 'kPa', fmtVpd);
    setText('pk-vpd-band', current.vpd_in_range ? 'en su banda' : 'fuera de su banda');
}

function renderOutside() {
    const out = current || {};
    if (known(out.outside_humidity)) setReading('pk-out-rh', out.outside_humidity, '%');
    else setText('pk-out-rh', '--');
    if (known(out.outside_temperature)) setReading('pk-out-t', out.outside_temperature, '°C');
    else setText('pk-out-t', '--');
    setText('pk-out-rh-diff', signedDiff(out.humidity, out.outside_humidity, ' pts'));
    setText('pk-out-t-diff', signedDiff(out.temperature, out.outside_temperature, ' °C'));
    setText('pk-out-note', outsideNote(current));
}

async function refreshNow() {
    current = await quietly(getJSON('/api/current-data'));
    renderNow();
}

async function refreshGrow() {
    const [grow, config] = await Promise.all([
        quietly(getJSON('/api/grows/active')),
        quietly(getJSON('/api/config')),
    ]);
    if (config) {
        Object.assign(STAGE_NAMES, config.stage_names || {});
        setStageNames(STAGE_NAMES);
    }
    if (!grow || grow.error) {
        setText('pk-grow', 'Sin cultivo activo');
        return;
    }
    const stage = STAGE_NAMES[grow.stage] || grow.stage;
    setText('pk-grow', `${grow.name} · ${stage}, día ${grow.day_in_stage} · día ${grow.day_of_grow} del cultivo`);
}

async function refreshWater() {
    const [today, list, projected] = await Promise.all([
        quietly(getJSON('/api/feeding/today')),
        quietly(getJSON('/api/irrigations?limit=5')),
        quietly(getJSON('/api/irrigation-plan')),
    ]);
    renderPlan(projected);
    feedingToday = today && !today.error ? today : null;
    const now = new Date();
    const irrigations = list?.irrigations || [];
    setText('pk-last', list ? lastWatering(irrigations, now) : 'No se pudo leer el registro de riegos.');
    // With a schedule the projected cards already say what the plan asks for.
    setText('pk-plan', projected?.schedule ? '' : planLine(feedingToday));

    const ol = $('pk-history');
    ol.replaceChildren(...irrigations.slice(0, 5).map(irrigation => {
        const li = document.createElement('li');
        const when = document.createElement('span');
        when.textContent = compactDate(irrigation.date, now);
        const what = document.createElement('span');
        what.textContent = wateringSummary(irrigation);
        li.append(when, what);
        return li;
    }));
}

async function refreshDay() {
    const history = await quietly(getJSON('/api/sensor-history?period=24h'));
    const rows = history?.data || [];
    const rh = rows.map(r => ({ t: r.timestamp, v: r.gap ? null : r.humidity }));
    const t = rows.map(r => ({ t: r.timestamp, v: r.gap ? null : r.temperature }));
    const rhOut = rows.map(r => ({ t: r.timestamp, v: r.gap ? null : r.outside_humidity }));
    const tOut = rows.map(r => ({ t: r.timestamp, v: r.gap ? null : r.outside_temperature }));
    const band = current?.humidity_band || null;
    $('pk-spark-rh').innerHTML = sparkline(rh, {
        band, unit: ' %', label: 'Humedad', color: 'var(--data-water)', ref: rhOut });
    $('pk-spark-t').innerHTML = sparkline(t, {
        unit: ' °C', label: 'Temperatura', color: 'var(--data-temp)', ref: tOut });
    setText('pk-day-note', [
        'La línea punteada gris es afuera de la carpa.',
        band ? 'La franja es el objetivo de humedad de la etapa.' : '',
    ].filter(Boolean).join(' '));
}

async function refreshAll() {
    await refreshNow();
    // The grow first: the plan's cards name the stage, and the names come with it.
    await refreshGrow();
    await Promise.all([refreshWater(), refreshDay()]);
}

setupWatering({
    getToday: () => feedingToday,
    saved: () => { refreshWater(); },
});
setupPlan({ saved: () => { refreshWater(); } });

refreshAll();
setInterval(() => { if (!document.hidden) refreshNow(); }, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll(); });
