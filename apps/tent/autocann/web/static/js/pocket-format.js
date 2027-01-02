/**
 * The phone view's words: every sentence it shows, built from the API's
 * numbers. No DOM here, so tests/js can check the wording directly.
 */

const NUM = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const DOSE = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const WEEKDAY = new Intl.DateTimeFormat('es-AR', { weekday: 'long' });
const WEEKDAY_SHORT = new Intl.DateTimeFormat('es-AR', { weekday: 'short' });

const VPD = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtVpd = n => (n === null || n === undefined || Number.isNaN(n) ? '--' : VPD.format(n));

export const fmt = n => (n === null || n === undefined || Number.isNaN(n) ? '--' : NUM.format(n));

/** What the controller is doing, in the words of the equipment in this tent. */
const DOING = {
    dehumidify: 'El extractor está sacando humedad.',
    humidify: 'El humidificador está andando.',
    idle: 'Nada prendido: está en rango o esperando.',
};

/** How far outside the band a reading has to be before it is worth a word. */
const MARGIN = 0.5;

/**
 * The headline: one word for the tent and how far off it is.
 *
 * Only humidity is judged, because it is the only thing this tent controls.
 * `tone` is for colour: ok, warn (off the band) or idle (nothing to say).
 */
export function verdict(current) {
    if (!current || current.humidity === undefined) {
        return { text: 'Sin datos de la carpa', tone: 'idle' };
    }
    const [lo, hi] = current.humidity_band || [];
    const rh = current.humidity;
    if (lo === undefined || hi === undefined) return { text: 'Leyendo', tone: 'idle' };
    if (rh > hi + MARGIN) return { text: `Húmeda: ${fmt(rh - hi)} puntos arriba`, tone: 'warn' };
    if (rh < lo - MARGIN) return { text: `Seca: ${fmt(lo - rh)} puntos abajo`, tone: 'warn' };
    return { text: 'En rango', tone: 'ok' };
}

export function doing(current) {
    if (!current) return '';
    const base = DOING[current.control_action] || '';
    const quiet = (current.quiet_hours || []).length ? ' Franja de silencio activa.' : '';
    return base + quiet;
}

/**
 * How old the reading is, said only when it matters: a number from the
 * sensor a few seconds ago needs no caption.
 */
export function ageNote(current, nowSeconds) {
    if (!current || !current.timestamp) return 'No llegan datos de la carpa.';
    const age = Math.max(0, nowSeconds - current.timestamp);
    if (age < 120) return '';
    return `Último dato hace ${duration(age)}: el sensor o el lazo no están mandando.`;
}

export function duration(seconds) {
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return `${hours} h${minutes % 60 && hours < 6 ? ` ${minutes % 60} min` : ''}`;
    return `${Math.round(hours / 24)} días`;
}

/** Local calendar date as YYYY-MM-DD, `daysAgo` days before `now`. */
export function isoDate(now, daysAgo = 0) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Whole calendar days between a YYYY-MM-DD and today. */
export function daysSince(date, now) {
    const [y, m, d] = date.split('-').map(Number);
    const then = new Date(y, m - 1, d);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((today - then) / 86400000);
}

/** "hoy", "ayer", "mié 30": the left column of the history list. */
export function compactDate(date, now) {
    const days = daysSince(date, now);
    if (days === 0) return 'hoy';
    if (days === 1) return 'ayer';
    const [y, m, d] = date.split('-').map(Number);
    const day = new Date(y, m - 1, d);
    return `${WEEKDAY_SHORT.format(day).replace('.', '')} ${d}`;
}

export function dayWord(date, now) {
    const days = daysSince(date, now);
    if (days <= 0) return 'hoy';
    if (days === 1) return 'ayer';
    if (days < 7) {
        const [y, m, d] = date.split('-').map(Number);
        return `hace ${days} días (el ${WEEKDAY.format(new Date(y, m - 1, d))})`;
    }
    return `hace ${days} días`;
}

/** "Último riego: ayer · 10 L con el plan" — or the nudge when there is none. */
export function lastWatering(irrigations, now) {
    if (!irrigations || !irrigations.length) {
        return 'Todavía no anotaste ningún riego en este cultivo.';
    }
    const last = irrigations[0];
    return `Último riego: ${dayWord(last.date, now)} · ${wateringSummary(last)}`;
}

export function wateringSummary(irrigation) {
    const what = irrigation.items && irrigation.items.length
        ? `con ${irrigation.items.length} ${irrigation.items.length === 1 ? 'producto' : 'productos'}`
        : 'sólo agua';
    const extras = [];
    if (irrigation.ph !== null && irrigation.ph !== undefined) extras.push(`pH ${fmt(irrigation.ph)}`);
    if (irrigation.ec !== null && irrigation.ec !== undefined) extras.push(`EC ${fmt(irrigation.ec)}`);
    return `${fmt(irrigation.litres)} L ${what}${extras.length ? ` · ${extras.join(' · ')}` : ''}`;
}

/** What this week's plan asks for, as the line under the button. */
export function planLine(today) {
    if (!today) return '';
    if (today.water_only) return 'Esta semana el plan dice sólo agua.';
    const n = (today.items || []).length;
    if (!n) return 'No hay productos cargados en el plan para esta semana.';
    return `Esta semana (${today.week} de ${today.weeks_in_stage}) el plan lleva ${n} ${n === 1 ? 'producto' : 'productos'}.`;
}

/** One dose, scaled to the litres being mixed: "4 ml/L → 40 ml". */
export function doseLine(item, litres) {
    const unit = item.unit === 'g/L' ? 'g' : 'ml';
    return `${DOSE.format(item.dose)} ${item.unit} → ${DOSE.format(item.dose * litres)} ${unit}`;
}

/** The items to store for a watering, or [] for plain water. */
export function itemsFor(what, today) {
    if (what !== 'plan' || !today || today.water_only) return [];
    return (today.items || []).map(item => ({
        product_id: item.product_id,
        name: item.name,
        unit: item.unit,
        dose: item.dose,
        on_plan: true,
    }));
}

// ---------------------------------------------------------------------------
// Outside the tent
// ---------------------------------------------------------------------------

/**
 * Grams of water per cubic metre of air. Relative humidity cannot compare two
 * air masses at different temperatures; this can, and it is what decides
 * whether swapping tent air for room air dries the tent.
 */
export function absoluteHumidity(t, rh) {
    const saturation = 6.112 * Math.exp((17.67 * t) / (t + 243.5));
    return (saturation * rh * 2.1674) / (273.15 + t);
}

const known = v => v !== null && v !== undefined && !Number.isNaN(v);

/** "+3,2 °C adentro" — how the inside compares, signed from the inside. */
export function signedDiff(inside, outside, unit) {
    if (!known(inside) || !known(outside)) return '';
    const d = inside - outside;
    if (Math.abs(d) < 0.05) return 'igual que adentro';
    return `adentro ${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}${unit}`;
}

/**
 * Whether the room air can dry the tent, in one sentence. Compared in g/m³,
 * with a 1 g/m³ margin so a near tie is called a tie.
 */
export function outsideNote(current) {
    if (!current || !known(current.outside_temperature) || !known(current.outside_humidity)) {
        return 'Sin datos del sensor de afuera.';
    }
    if (!known(current.temperature) || !known(current.humidity)) return '';
    const inside = absoluteHumidity(current.temperature, current.humidity);
    const outside = absoluteHumidity(current.outside_temperature, current.outside_humidity);
    const both = `(${fmt(outside)} contra ${fmt(inside)} g/m³ adentro)`;
    if (outside < inside - 1) return `El aire de afuera tiene menos agua ${both}: sacar aire de la carpa baja la humedad.`;
    if (outside > inside + 1) return `El aire de afuera tiene más agua ${both}: ventilar no baja la humedad, la sube.`;
    return `El aire de afuera tiene casi la misma agua ${both}: ventilar casi no cambia la humedad.`;
}

// ---------------------------------------------------------------------------
// Projected waterings
// ---------------------------------------------------------------------------

function parseDate(date) {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d);
}

/** "Hoy, martes 5", "Mañana, miércoles 6", "Ayer, lunes 4", "Viernes 8". */
export function shortDate(date, now) {
    const day = parseDate(date);
    const label = `${WEEKDAY.format(day)} ${day.getDate()}`;
    const delta = -daysSince(date, now);
    if (delta === 0) return `Hoy, ${label}`;
    if (delta === 1) return `Mañana, ${label}`;
    if (delta === -1) return `Ayer, ${label}`;
    return label.charAt(0).toUpperCase() + label.slice(1);
}

const WATER_ONLY_WHY = { seedling: 'plántula', flush: 'lavado' };

/** "10 L · semana 2 de floración · 6 productos", or the water-only reason. */
export function entrySummary(entry, stageNames = {}) {
    const stage = stageNames[entry.stage] || entry.stage || '';
    const week = entry.week ? `semana ${entry.week}${stage ? ` de ${stage.toLowerCase()}` : ''}` : stage;
    const n = (entry.items || []).length;
    const what = entry.water_only
        ? `sólo agua (${WATER_ONLY_WHY[entry.water_only] || entry.water_only})`
        : n ? `${n} ${n === 1 ? 'producto' : 'productos'}` : 'sólo agua';
    return [`${fmt(entry.litres)} L`, week, what].filter(Boolean).join(' · ');
}

/** The body POST /api/irrigations takes, for a projected watering confirmed as is. */
export function confirmBody(entry) {
    return {
        litres: entry.litres,
        date: entry.date,
        items: itemsFor('plan', entry),
        notes: '',
    };
}

/** Weekdays 0-6 (Monday first), as the schedule chips label them. */
export const WEEKDAY_CHIPS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
