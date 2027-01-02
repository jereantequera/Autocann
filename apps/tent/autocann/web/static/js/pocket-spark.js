/**
 * A sparkline in inline SVG: one series, its min and max written at the ends,
 * and an optional band drawn behind it. Gaps in the data break the line.
 */

import { fmt } from './pocket-format.js';

const W = 320;
const H = 64;
const PAD = 4;

/**
 * `points` are {t, v} with v null at a gap. `band` is [lo, hi] or null.
 * Returns an SVG string, or a short note when there is nothing to draw.
 */
export function sparkline(points, {
    band = null, unit = '', label = '', color = 'var(--data-water)', ref = null,
} = {}) {
    const real = points.filter(p => p.v !== null && p.v !== undefined);
    if (real.length < 2) return `<p class="pk-age">${label}: sin datos en las últimas 24 h.</p>`;

    const values = real.map(p => p.v);
    // `ref` is a second series drawn behind, muted and dashed: outside the tent.
    const refReal = (ref || []).filter(p => p.v !== null && p.v !== undefined);
    const scale = values.concat(refReal.map(p => p.v));
    let lo = Math.min(...scale);
    let hi = Math.max(...scale);
    if (band) { lo = Math.min(lo, band[0]); hi = Math.max(hi, band[1]); }
    if (hi - lo < 1) { hi += 0.5; lo -= 0.5; }

    const t0 = points[0].t;
    const t1 = points[points.length - 1].t;
    const x = t => PAD + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * PAD);
    const y = v => PAD + (1 - (v - lo) / (hi - lo)) * (H - 2 * PAD);

    const path = series => {
        let d = '';
        let pen = false;
        for (const p of series) {
            if (p.v === null || p.v === undefined) { pen = false; continue; }
            d += `${pen ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
            pen = true;
        }
        return d;
    };
    const d = path(points);
    const refPath = refReal.length > 1
        ? `<path d="${path(ref)}" fill="none" stroke="var(--data-outside)" stroke-width="1.5"
                 stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`
        : '';

    const bandRect = band
        ? `<rect x="0" width="${W}" y="${y(band[1]).toFixed(1)}" height="${(y(band[0]) - y(band[1])).toFixed(1)}" class="pk-spark__band"/>`
        : '';
    const last = real[real.length - 1];
    const min = Math.min(...values);
    const max = Math.max(...values);

    return `
        <div class="pk-spark__head"><span>${label}</span><span>mín ${fmt(min)}${unit} · máx ${fmt(max)}${unit}</span></div>
        <svg viewBox="0 0 ${W} ${H}" role="img"
             aria-label="${label}: entre ${fmt(min)} y ${fmt(max)}${unit} en las últimas 24 horas">
            ${bandRect}
            ${refPath}
            <path d="${d}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"
                  stroke-linejoin="round" stroke-linecap="round"/>
            <circle cx="${x(last.t).toFixed(1)}" cy="${y(last.v).toFixed(1)}" r="3" fill="${color}"/>
        </svg>`;
}
