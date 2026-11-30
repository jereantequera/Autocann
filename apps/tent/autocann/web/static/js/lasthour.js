/**
 * Última hora: how the tent has been for the last sixty minutes, on the panel
 * itself, under the VPD chart. The readouts say how it is now and the chart's
 * trail is hourly averages, so neither could say "the humidity dipped twenty
 * minutes ago"; this strip can.
 *
 * The rows are the raw samples of the active grow (/api/sensor-history?period=1h,
 * one every five minutes) with the live reading appended, so the line ends
 * where the readouts are.
 *
 * The maths and the markup are pure functions (tests/js/lasthour.test.mjs).
 * Only the wiring at the bottom touches the page.
 */

import { apiGet } from './api.js';
import { escapeHtml, fmtComma, parseLocalDatetime } from './util.js';

const WINDOW_MS = 60 * 60 * 1000;
/** Two missed samples (they are five minutes apart) break the line. */
const GAP_MS = 11 * 60 * 1000;
/** Sparkline size in SVG units; it is stretched to the width it gets. */
const SPARK = { width: 240, height: 48, pad: 4 };

/**
 * Each metric the strip shows. `steady` is the change too small to call a
 * rise or a fall: about what the sensor wobbles by on its own.
 */
const METRICS = {
    temperature: { label: 'Temperatura', unit: '°C', decimals: 1, steady: 0.3, cls: 'temp' },
    humidity: { label: 'Humedad', unit: '%', decimals: 0, steady: 1, cls: 'humidity' },
    vpd: { label: 'VPD de hoja', unit: 'kPa', decimals: 2, steady: 0.05, cls: 'vpd' },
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
function hourRows(rows, current) {
    const usable = (rows || []).filter(hasReading).sort((a, b) => timeOf(a) - timeOf(b));
    if (hasReading(current) && (!usable.length || timeOf(current) > timeOf(usable.at(-1)))) {
        usable.push(current);
    }
    if (!usable.length) return [];
    const from = timeOf(usable.at(-1)) - WINDOW_MS;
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

/**
 * The sparkline of one metric across the hour, as an SVG string.
 *
 * x is time, not sample index, so a hole in the data is a hole in the line.
 * The y range is the data's own, widened to the band when there is one so the
 * band is always in view, and never narrower than `steady` so sensor noise is
 * not blown up into peaks.
 */
function sparklineSvg(rows, metric, band = null) {
    const value = metric === 'vpd' ? vpdOf : row => row[metric];
    const points = rows
        .map(row => ({ t: timeOf(row), v: value(row) }))
        .filter(p => Number.isFinite(p.v));
    if (!points.length) return '';

    const { width, height, pad } = SPARK;
    const tEnd = points.at(-1).t;
    const tStart = tEnd - WINDOW_MS;
    let lo = Math.min(...points.map(p => p.v));
    let hi = Math.max(...points.map(p => p.v));
    if (band) {
        lo = Math.min(lo, band[0]);
        hi = Math.max(hi, band[1]);
    }
    const minSpan = METRICS[metric].steady * 4;
    if (hi - lo < minSpan) {
        const mid = (hi + lo) / 2;
        lo = mid - minSpan / 2;
        hi = mid + minSpan / 2;
    }
    const x = t => round1(pad + (t - tStart) / WINDOW_MS * (width - 2 * pad));
    const y = v => round1(pad + (hi - v) / (hi - lo) * (height - 2 * pad));

    const segments = [[]];
    points.forEach((p, i) => {
        if (i > 0 && p.t - points[i - 1].t > GAP_MS) segments.push([]);
        segments.at(-1).push(`${x(p.t)},${y(p.v)}`);
    });

    const parts = [];
    if (band) {
        const top = y(band[1]);
        parts.push(`<rect class="panel-hour__band" x="0" y="${top}" width="${width}" `
            + `height="${round1(y(band[0]) - top)}"></rect>`);
    }
    for (const segment of segments) {
        if (segment.length > 1) {
            parts.push(`<polyline class="panel-hour__line" points="${segment.join(' ')}"></polyline>`);
        }
    }

    return `<svg class="panel-hour__spark panel-hour__spark--${METRICS[metric].cls}" `
        + `viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">`
        + `${parts.join('')}</svg>`;
}

/** One column: the average big, the line, then the range and the move. */
function metricHtml(rows, summary, metric, band) {
    const { label, unit, decimals } = METRICS[metric];
    const stats = summary[metric];
    const avg = stats ? fmtComma(stats.avg, decimals) : '--';
    const range = stats
        ? `${fmtComma(stats.min, decimals)} – ${fmtComma(stats.max, decimals)}` : '--';
    const change = changeText(stats, metric);
    return `<div class="panel-hour__metric">
        <span class="ac-readout__label">${escapeHtml(label)}</span>
        <span class="panel-hour__avg">${escapeHtml(avg)}<span class="ac-readout__unit"> ${escapeHtml(unit)} prom.</span></span>
        ${sparklineSvg(rows, metric, band)}
        <span class="ac-readout__sub">${escapeHtml(range)}${change
            ? `<span class="panel-hour__sep"> · </span><span class="panel-hour__change">${escapeHtml(change)}</span>` : ''}</span>
    </div>`;
}

/** The sentence beside the heading: how much of the hour was inside the band. */
function inRangeText(summary) {
    const { percent, inRange, total } = summary.inRange;
    if (percent === null) return 'Sin banda para comparar';
    return `En rango ${percent} % del tiempo · ${inRange} de ${total} lecturas`;
}

/** The whole strip's body, or the empty state when there is nothing to show. */
function renderHourHtml(rows, band, humidityBand) {
    if (!rows.length) {
        return '<p class="ac-readout__sub">Sin lecturas en la última hora.</p>';
    }
    const summary = hourSummary(rows, band);
    const vpdBand = band?.kind !== 'humidity'
        && Number.isFinite(band?.vpd_min) && Number.isFinite(band?.vpd_max)
        ? [band.vpd_min, band.vpd_max] : null;
    const rhBand = Array.isArray(humidityBand) && humidityBand.length === 2
        && humidityBand.every(Number.isFinite) ? humidityBand : null;
    return `<div class="panel-hour__grid">
        ${metricHtml(rows, summary, 'temperature', null)}
        ${metricHtml(rows, summary, 'humidity', rhBand)}
        ${metricHtml(rows, summary, 'vpd', vpdBand)}
    </div>`;
}

// ===============================
// Page
// ===============================

const view = { rows: [], current: null, band: null };

function renderLastHour() {
    const body = document.getElementById('panel-hour-body');
    const meta = document.getElementById('panel-hour-meta');
    if (!body) return;

    const rows = hourRows(view.rows, view.current);
    body.innerHTML = renderHourHtml(rows, view.band, view.current?.humidity_band);
    if (meta) meta.textContent = rows.length ? inRangeText(hourSummary(rows, view.band)) : '';
}

/** Raw samples of the active grow; the panel polls it once a minute. */
function fetchLastHour() {
    return apiGet('/api/sensor-history?period=1h', { key: 'panel-last-hour' }).then(data => {
        if (!data || !Array.isArray(data.data)) return;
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
    hourRows, hourSummary, changeText, sparklineSvg, renderHourHtml, inRangeText,
    fetchLastHour, setLastHourCurrent, setLastHourBand, renderLastHour,
};
