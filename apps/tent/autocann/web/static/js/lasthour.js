/**
 * Última hora: how the tent has been for the last hour (or two, four, six or
 * twelve, from the chips above it), on the panel
 * itself, under the VPD chart. The readouts say how it is now and the chart's
 * trail is hourly averages, so neither could say "the humidity dipped twenty
 * minutes ago"; this strip can.
 *
 * The rows are the raw samples of the active grow (/api/sensor-history?period=Nh,
 * one every five minutes) with the live reading appended, so the line ends
 * where the readouts are.
 *
 * The maths and the markup are pure functions (tests/js/lasthour.test.mjs).
 * Only the wiring at the bottom touches the page.
 */

import { apiGet } from './api.js';
import { escapeHtml, fmtComma, parseLocalDatetime } from './util.js';

const HOUR_MS = 60 * 60 * 1000;
/** The chips, in hours. One is the default: it is what the strip was made for. */
const RANGES = [1, 2, 4, 6, 12];
const DEFAULT_HOURS = 1;
const STORAGE_KEY = 'autocann.panel.lastHourRange';
/** Two missed samples (they are five minutes apart) break the line. */
const GAP_MS = 11 * 60 * 1000;
/** Room above and below the line inside the plot, in percent of its height. */
const PLOT_PAD = 8;

/**
 * Each metric the strip shows. `steady` is the change too small to call a
 * rise or a fall: about what the sensor wobbles by on its own. `step` is what
 * the scale's ends are rounded to, so the axis reads 27,5 and 28,5 rather
 * than 27,63 and 28,21; `tickDecimals` is how they are written.
 */
const METRICS = {
    temperature: { label: 'Temperatura', unit: '°C', decimals: 1, steady: 0.3, step: 0.5, tickDecimals: 1, cls: 'temp' },
    humidity: { label: 'Humedad', unit: '%', decimals: 0, steady: 1, step: 2, tickDecimals: 0, cls: 'humidity' },
    vpd: { label: 'VPD de hoja', unit: 'kPa', decimals: 2, steady: 0.05, step: 0.1, tickDecimals: 1, cls: 'vpd' },
};

function timeOf(row) {
    if (Number.isFinite(row?.timestamp)) return row.timestamp * 1000;
    return parseLocalDatetime(row?.datetime).getTime();
}

/** The leaf reading is what the band is about; the air one stands in without it. */
function vpdOf(row) {
    return Number.isFinite(row?.leaf_vpd) ? row.leaf_vpd : row?.vpd;
}

function hasReading(row) {
    return !!row && Number.isFinite(row.temperature) && Number.isFinite(row.humidity)
        && Number.isFinite(timeOf(row));
}

/**
 * The samples of the hour, oldest first, with the live reading at the end.
 *
 * Gap markers from the API carry no measurements and drop out here; the gap
 * itself shows as a break in the line, from the timestamps. The window is
 * measured back from the newest reading rather than from the browser's clock,
 * which on a wall tablet is not always right.
 */
function hourRows(rows, current, windowMs = HOUR_MS) {
    const usable = (rows || []).filter(hasReading).sort((a, b) => timeOf(a) - timeOf(b));
    if (hasReading(current) && (!usable.length || timeOf(current) > timeOf(usable.at(-1)))) {
        usable.push(current);
    }
    if (!usable.length) return [];
    const from = timeOf(usable.at(-1)) - windowMs;
    return usable.filter(row => timeOf(row) >= from);
}

/** min, max, average, and how much it moved from the first reading to the last. */
function seriesStats(values) {
    const usable = values.filter(Number.isFinite);
    if (!usable.length) return null;
    return {
        min: Math.min(...usable),
        max: Math.max(...usable),
        avg: usable.reduce((sum, v) => sum + v, 0) / usable.length,
        change: usable.at(-1) - usable[0],
    };
}

/** Whether a row sits inside the band its stage asks for, or null if it cannot say. */
function rowInBand(row, band) {
    if (!band) return null;
    if (band.kind === 'humidity') {
        const point = (band.points || [])[0];
        if (!point || !Number.isFinite(row.humidity)) return null;
        return row.humidity >= point.humidity_low && row.humidity <= point.humidity_high;
    }
    const value = vpdOf(row);
    if (!Number.isFinite(value) || !Number.isFinite(band.vpd_min) || !Number.isFinite(band.vpd_max)) {
        return null;
    }
    return value >= band.vpd_min && value <= band.vpd_max;
}

/**
 * Everything the strip says, from the rows and the band.
 *
 * @returns {{count: number, minutes: number,
 *            temperature: ?object, humidity: ?object, vpd: ?object,
 *            inRange: {inRange: number, total: number, percent: ?number}}}
 */
function hourSummary(rows, band) {
    const judged = rows.map(row => rowInBand(row, band)).filter(v => v !== null);
    const inRange = judged.filter(Boolean).length;
    const minutes = rows.length > 1
        ? Math.round((timeOf(rows.at(-1)) - timeOf(rows[0])) / 60000) : 0;
    return {
        count: rows.length,
        minutes,
        temperature: seriesStats(rows.map(r => r.temperature)),
        humidity: seriesStats(rows.map(r => r.humidity)),
        vpd: seriesStats(rows.map(vpdOf)),
        inRange: {
            inRange,
            total: judged.length,
            percent: judged.length ? Math.round((inRange / judged.length) * 100) : null,
        },
    };
}

/** "subió 0,8 °C", "bajó 3 %", or "estable" when the move is within the noise. */
function changeText(stats, metric) {
    if (!stats || !Number.isFinite(stats.change)) return '';
    const { unit, decimals, steady } = METRICS[metric];
    if (Math.abs(stats.change) < steady) return 'estable';
    const verb = stats.change > 0 ? 'subió' : 'bajó';
    // A no-break space: on a phone "16 %" must not end a line on its number.
    return `${verb} ${fmtComma(Math.abs(stats.change), decimals)}\u00a0${unit}`;
}

function round1(value) {
    return Math.round(value * 10) / 10;
}

function valueOf(metric) {
    return metric === 'vpd' ? vpdOf : row => row[metric];
}

/** "16:05", in the browser's clock, for the axis and the tooltip. */
function clockText(ms) {
    const date = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Where everything of one chart sits, in percent of its plot box.
 *
 * x is time across the hour, not sample index, so a hole in the data is a
 * hole in the line. The scale is the data's own, widened to the band when
 * there is one so the band is always in view, never narrower than four times
 * `steady` so sensor noise is not blown up into peaks, and rounded out to
 * `step` so its two ends are numbers worth printing on the axis.
 *
 * @returns {?{lo: number, hi: number, tStart: number, tEnd: number,
 *             points: Array<{t: number, v: number, x: number, y: number}>,
 *             segments: Array<Array<number>>, band: ?{top: number, bottom: number}}}
 */
function chartModel(rows, metric, band = null, windowMs = HOUR_MS) {
    const value = valueOf(metric);
    const raw = rows
        .map(row => ({ t: timeOf(row), v: value(row) }))
        .filter(p => Number.isFinite(p.v));
    if (!raw.length) return null;

    const { steady, step } = METRICS[metric];
    let lo = Math.min(...raw.map(p => p.v));
    let hi = Math.max(...raw.map(p => p.v));
    if (band) {
        lo = Math.min(lo, band[0]);
        hi = Math.max(hi, band[1]);
    }
    const minSpan = steady * 4;
    if (hi - lo < minSpan) {
        const mid = (hi + lo) / 2;
        lo = mid - minSpan / 2;
        hi = mid + minSpan / 2;
    }
    // Rounded out to the step; the tiny epsilon keeps 28.0 / 0.5 from
    // becoming 56.0000001 and ceiling one step too far.
    lo = Math.floor(lo / step + 1e-9) * step;
    hi = Math.ceil(hi / step - 1e-9) * step;
    // An even number of steps, so the middle line is a round number too.
    if (Math.round((hi - lo) / step) % 2 === 1) hi += step;

    const tEnd = raw.at(-1).t;
    const tStart = tEnd - windowMs;
    const x = t => round1((t - tStart) / windowMs * 100);
    const y = v => round1(PLOT_PAD + (hi - v) / (hi - lo) * (100 - 2 * PLOT_PAD));

    const points = raw.map(p => ({ ...p, x: x(p.t), y: y(p.v) }));
    const segments = [[]];
    points.forEach((p, i) => {
        if (i > 0 && p.t - points[i - 1].t > GAP_MS) segments.push([]);
        segments.at(-1).push(i);
    });

    return {
        lo, hi, tStart, tEnd, windowMs, points, segments,
        yLo: y(lo), yHi: y(hi),
        band: band ? { top: y(band[1]), bottom: y(band[0]) } : null,
    };
}

/** The sample closest in time to a spot across the plot (0-100). */
function nearestPoint(model, xPct) {
    if (!model?.points.length) return null;
    return model.points.reduce((best, p) => (Math.abs(p.x - xPct) < Math.abs(best.x - xPct) ? p : best));
}

/** The tooltip's text for one sample: "16:05 · 27,9 °C". */
function pointText(point, metric) {
    const { unit, decimals } = METRICS[metric];
    return `${clockText(point.t)} · ${fmtComma(point.v, decimals)}\u00a0${unit}`;
}

/**
 * One chart: the plot with its scale on the right and the clock under it.
 *
 * The line and the band are an SVG stretched to its box; everything that has
 * to keep its shape - the labels, the dot at "now", the tooltip - is HTML laid
 * over it at the same percentages, so a stretched circle or squashed text can
 * not happen.
 */
function chartHtml(model, metric) {
    if (!model) return '';
    const { tickDecimals, cls } = METRICS[metric];
    const lines = model.segments
        .filter(seg => seg.length > 1)
        .map(seg => `<polyline class="panel-hour__line" points="${seg
            .map(i => `${model.points[i].x},${model.points[i].y}`).join(' ')}"></polyline>`)
        .join('');
    const band = model.band
        ? `<rect class="panel-hour__band" x="0" y="${model.band.top}" width="100" `
            + `height="${round1(model.band.bottom - model.band.top)}"></rect>` : '';
    const grid = [model.yHi, round1((model.yHi + model.yLo) / 2), model.yLo]
        .map(y => `<line class="panel-hour__grid-line" x1="0" x2="100" y1="${y}" y2="${y}"></line>`)
        .join('');
    const last = model.points.at(-1);
    const mid = (model.lo + model.hi) / 2;

    return `<div class="panel-hour__chart panel-hour__chart--${cls}" data-metric="${metric}">
        <div class="panel-hour__plot">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${band}${grid}${lines}</svg>
            <span class="panel-hour__now" style="left:${last.x}%;top:${last.y}%" aria-hidden="true"></span>
            <span class="panel-hour__cursor" hidden></span>
            <span class="panel-hour__tip" role="status" hidden></span>
        </div>
        <div class="panel-hour__yaxis" aria-hidden="true">
            <span style="top:${model.yHi}%">${escapeHtml(fmtComma(model.hi, tickDecimals))}</span>
            <span style="top:${round1((model.yHi + model.yLo) / 2)}%">${escapeHtml(fmtComma(mid, tickDecimals))}</span>
            <span style="top:${model.yLo}%">${escapeHtml(fmtComma(model.lo, tickDecimals))}</span>
        </div>
        <div class="panel-hour__xaxis" aria-hidden="true">
            <span>${clockText(model.tStart)}</span>
            <span>${clockText(model.tStart + model.windowMs / 2)}</span>
            <span>ahora</span>
        </div>
    </div>`;
}

/** "objetivo 72 – 80 %", next to a swatch of the shaded band: the key to it. */
function bandText(band, metric) {
    if (!band) return '';
    const { unit, decimals } = METRICS[metric];
    return `objetivo ${fmtComma(band[0], decimals)} – ${fmtComma(band[1], decimals)}\u00a0${unit}`;
}

/** One column: the average big, the chart, then the extremes, the move and the key. */
function metricHtml(rows, summary, metric, band, windowMs) {
    const { label, unit, decimals } = METRICS[metric];
    const stats = summary[metric];
    const avg = stats ? fmtComma(stats.avg, decimals) : '--';
    // Each half kept whole: a narrow column breaks at the dot, not inside "máx 25,1".
    const range = stats
        ? `<span class="panel-hour__nowrap">mín ${escapeHtml(fmtComma(stats.min, decimals))}</span> · `
            + `<span class="panel-hour__nowrap">máx ${escapeHtml(fmtComma(stats.max, decimals))}</span>`
        : '--';
    const change = changeText(stats, metric);
    const key = bandText(band, metric);
    return `<div class="panel-hour__metric">
        <span class="ac-readout__label">${escapeHtml(label)}</span>
        <span class="panel-hour__avg">${escapeHtml(avg)}<span class="ac-readout__unit"> ${escapeHtml(unit)} prom.</span></span>
        ${chartHtml(chartModel(rows, metric, band, windowMs), metric)}
        <span class="ac-readout__sub">${range}${change
            ? ` · <span class="panel-hour__nowrap">${escapeHtml(change)}</span>` : ''}</span>
        ${key ? `<span class="ac-readout__sub panel-hour__key">${escapeHtml(key)}</span>` : ''}
    </div>`;
}

/** The sentence beside the heading: how much of the hour was inside the band. */
function inRangeText(summary) {
    const { percent, inRange, total } = summary.inRange;
    if (percent === null) return 'Sin banda para comparar';
    return `En rango ${percent} % del tiempo · ${inRange} de ${total} lecturas`;
}

/** The band each chart shades: the stage's VPD range, and the humidity target now. */
function chartBands(band, humidityBand) {
    const vpd = band?.kind !== 'humidity'
        && Number.isFinite(band?.vpd_min) && Number.isFinite(band?.vpd_max)
        ? [band.vpd_min, band.vpd_max] : null;
    const humidity = Array.isArray(humidityBand) && humidityBand.length === 2
        && humidityBand.every(Number.isFinite) ? humidityBand : null;
    return { temperature: null, humidity, vpd };
}

/** "Última hora", "Últimas 4 horas": the heading follows the chip. */
function rangeTitle(hours) {
    return hours === 1 ? 'Última hora' : `Últimas ${hours} horas`;
}

/** The whole strip's body, or the empty state when there is nothing to show. */
function renderHourHtml(rows, band, humidityBand, hours = DEFAULT_HOURS) {
    if (!rows.length) {
        const when = hours === 1 ? 'la última hora' : `las últimas ${hours} horas`;
        return `<p class="ac-readout__sub">Sin lecturas en ${escapeHtml(when)}.</p>`;
    }
    const summary = hourSummary(rows, band);
    const bands = chartBands(band, humidityBand);
    return `<div class="panel-hour__grid">
        ${Object.keys(METRICS).map(metric =>
            metricHtml(rows, summary, metric, bands[metric], hours * HOUR_MS)).join('')}
    </div>`;
}

// ===============================
// Page
// ===============================

const view = { rows: [], current: null, band: null, models: {}, hours: DEFAULT_HOURS };

/** The range picked last on this screen; a wall tablet should keep its choice. */
function readRange() {
    try {
        const hours = Number(localStorage.getItem(STORAGE_KEY));
        return RANGES.includes(hours) ? hours : DEFAULT_HOURS;
    } catch {
        return DEFAULT_HOURS;
    }
}

function saveRange(hours) {
    try {
        localStorage.setItem(STORAGE_KEY, String(hours));
    } catch {
        // Private mode or blocked storage: the choice lasts until the reload.
    }
}
/** Which chart the pointer is on and where across it, kept across redraws. */
const hover = { metric: null, x: 0 };

/** Shows the sample under the pointer on the chart it is over, and hides the rest. */
function syncHover(body) {
    for (const chart of body.querySelectorAll('.panel-hour__chart')) {
        const metric = chart.dataset.metric;
        const cursor = chart.querySelector('.panel-hour__cursor');
        const tip = chart.querySelector('.panel-hour__tip');
        const point = metric === hover.metric ? nearestPoint(view.models[metric], hover.x) : null;
        cursor.hidden = !point;
        tip.hidden = !point;
        if (!point) continue;
        cursor.style.left = `${point.x}%`;
        cursor.style.top = `${point.y}%`;
        tip.textContent = pointText(point, metric);
        tip.style.left = `${point.x}%`;
        // The tip hangs off the side with room for it.
        tip.classList.toggle('is-left', point.x > 60);
    }
}

function renderLastHour() {
    const body = document.getElementById('panel-hour-body');
    const meta = document.getElementById('panel-hour-meta');
    if (!body) return;

    const windowMs = view.hours * HOUR_MS;
    const rows = hourRows(view.rows, view.current, windowMs);
    const bands = chartBands(view.band, view.current?.humidity_band);
    view.models = Object.fromEntries(Object.keys(METRICS)
        .map(metric => [metric, chartModel(rows, metric, bands[metric], windowMs)]));
    body.innerHTML = renderHourHtml(rows, view.band, view.current?.humidity_band, view.hours);
    const title = document.getElementById('panel-hour-title');
    if (title) title.textContent = rangeTitle(view.hours);
    if (meta) meta.textContent = rows.length ? inRangeText(hourSummary(rows, view.band)) : '';
    syncHover(body);
}

/**
 * Hover, or a tap on a phone, shows the time and the value under the finger.
 * Delegated on the body because the charts are redrawn on every reading.
 */
function wireLastHour() {
    const body = document.getElementById('panel-hour-body');
    if (!body) return;

    view.hours = readRange();
    const chips = document.getElementById('panel-hour-ranges');
    const syncChips = () => chips?.querySelectorAll('[data-hours]').forEach(chip => {
        chip.setAttribute('aria-pressed', String(Number(chip.dataset.hours) === view.hours));
    });
    syncChips();
    chips?.addEventListener('click', event => {
        const chip = event.target.closest('[data-hours]');
        if (!chip) return;
        const hours = Number(chip.dataset.hours);
        if (!RANGES.includes(hours) || hours === view.hours) return;
        view.hours = hours;
        saveRange(hours);
        syncChips();
        hover.metric = null;
        // Drawn at once with the rows already here (hourRows cuts them to a
        // narrower window); a wider one fills in when its fetch lands.
        renderLastHour();
        fetchLastHour();
    });

    const follow = event => {
        const plot = event.target.closest('.panel-hour__plot');
        if (!plot) return;
        const rect = plot.getBoundingClientRect();
        hover.metric = plot.closest('.panel-hour__chart').dataset.metric;
        hover.x = (event.clientX - rect.left) / rect.width * 100;
        syncHover(body);
    };
    body.addEventListener('pointermove', follow);
    body.addEventListener('pointerdown', follow);
    // A mouse leaving lets go; a finger lifting does not, so the value stays
    // to be read until the next tap somewhere else.
    body.addEventListener('pointerout', event => {
        if (event.pointerType === 'touch' || !event.target.closest('.panel-hour__plot')) return;
        if (event.relatedTarget && event.target.closest('.panel-hour__plot')
            .contains(event.relatedTarget)) return;
        hover.metric = null;
        syncHover(body);
    });
    document.addEventListener('pointerdown', event => {
        if (hover.metric && !event.target.closest('.panel-hour__plot')) {
            hover.metric = null;
            syncHover(body);
        }
    });
}

/** Raw samples of the active grow; the panel polls it once a minute. */
function fetchLastHour() {
    const hours = view.hours;
    // One key per range: apiGet drops a request whose key is already in flight,
    // and a chip tapped during the poll's fetch must still get its own.
    const key = `panel-last-hour-${hours}`;
    return apiGet(`/api/sensor-history?period=${hours}h`, { key }).then(data => {
        // A reply for a range already left behind is dropped, not drawn.
        if (!data || !Array.isArray(data.data) || hours !== view.hours) return;
        view.rows = data.data;
        renderLastHour();
    });
}

function setLastHourCurrent(current) {
    view.current = current || null;
    renderLastHour();
}

/** The stage's band, as the VPD chart got it: one fetch, handed over. */
function setLastHourBand(band) {
    view.band = band || null;
    renderLastHour();
}

export {
    RANGES, rangeTitle, hourRows, hourSummary, changeText, chartModel, chartHtml, nearestPoint, pointText,
    renderHourHtml, inRangeText,
    fetchLastHour, setLastHourCurrent, setLastHourBand, renderLastHour, wireLastHour,
};
