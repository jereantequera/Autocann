/**
 * The phone view's words: every sentence it shows, built from the API's
 * numbers. No DOM here, so tests/js can check the wording directly.
 */

const NUM = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const DOSE = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const WEEKDAY = new Intl.DateTimeFormat('es-AR', { weekday: 'long' });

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
