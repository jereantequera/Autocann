/**
 * The next waterings, already worked out: day, litres and doses, to confirm.
 *
 * Today's card confirms in one tap; "Cambiar algo" opens the sheet with the
 * same values. A watering day that went by with nothing logged asks whether
 * it happened. Later ones show their doses, so the nutrients can be bought or
 * mixed ahead. The note about moving a watering sits above the list, in the
 * same muted style as everything else: it informs, it never interrupts.
 */

import {
    WEEKDAY_CHIPS, confirmBody, doseLine, entrySummary, shortDate,
} from './pocket-format.js';
import { openSheet, postWatering } from './pocket-water.js';

const $ = id => document.getElementById(id);
const DISMISSED_KEY = 'pk-dismissed-missed';

let stageNames = {};
let schedule = null;

export function setStageNames(names) {
    stageNames = names || {};
}

function dismissed() {
    try {
        return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]'));
    } catch {
        return new Set();
    }
}

function dismiss(date) {
    try {
        const set = dismissed();
        set.add(date);
        localStorage.setItem(DISMISSED_KEY, JSON.stringify([...set].slice(-20)));
    } catch { /* a private window: it just comes back on reload */ }
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(text, className, onClick) {
    const b = el('button', `pk-btn ${className}`, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
}

function dosesList(entry) {
    const ul = el('ul', 'pk-doses');
    for (const item of entry.water_only ? [] : entry.items || []) {
        const li = el('li');
        li.append(el('span', '', item.name), el('span', '', doseLine(item, entry.litres)));
        ul.append(li);
    }
    return ul;
}

async function confirmEntry(entry, node) {
    node.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
        await postWatering(confirmBody(entry));
    } catch (e) {
        node.querySelectorAll('button').forEach(b => { b.disabled = false; });
        node.append(el('p', 'pk-error', `No se pudo guardar: ${e.message}`));
    }
}

function entryCard(entry, now) {
    const card = el('li', `pk-entry pk-entry--${entry.status}`);
    const head = el('div', 'pk-entry__head');
    head.append(el('span', 'pk-entry__day', shortDate(entry.date, now)));
    if (entry.status === 'done') head.append(el('span', 'pk-entry__done', 'Regado'));
    card.append(head, el('p', 'pk-entry__sum', entrySummary(entry, stageNames)));

    if (entry.status === 'due') {
        card.append(dosesList(entry));
        const row = el('div', 'pk-entry__actions');
        row.append(
            button('Confirmar riego', 'pk-btn--small', () => confirmEntry(entry, card)),
            button('Cambiar algo', 'pk-btn--small pk-btn--ghost', () => openSheet(entry)),
        );
        card.append(row);
    } else if (entry.status === 'missed') {
        card.append(el('p', 'pk-entry__ask', 'No anotaste este riego. ¿Lo hiciste?'));
        const row = el('div', 'pk-entry__actions');
        row.append(
            button('Sí, como estaba', 'pk-btn--small', () => confirmEntry(entry, card)),
            button('Sí, con cambios', 'pk-btn--small pk-btn--ghost', () => openSheet(entry)),
            button('No regué', 'pk-btn--small pk-btn--ghost', () => { dismiss(entry.date); card.remove(); }),
        );
        card.append(row);
    } else if (entry.status === 'upcoming' && (entry.items || []).length && !entry.water_only) {
        const more = el('details', 'pk-entry__more');
        more.append(el('summary', '', 'Ver dosis'), dosesList(entry));
        card.append(more);
    }
    return card;
}

function renderAdvice(note) {
    const box = $('pk-advice');
    box.hidden = !note;
    box.textContent = note ? note.text : '';
}

export function renderPlan(data, now = new Date()) {
    schedule = data?.schedule || null;
    $('pk-schedule-label').textContent = schedule
        ? data.label : 'Todavía no cargaste qué días regás.';
    $('pk-schedule-edit').textContent = schedule ? 'Cambiar' : 'Cargar días';
    if (!schedule) openEditor();

    renderAdvice(data?.advice);
    const skip = dismissed();
    const entries = (data?.entries || []).filter(e => !(e.status === 'missed' && skip.has(e.date)));
    $('pk-entries').replaceChildren(...entries.map(e => entryCard(e, now)));
}

// ---------------------------------------------------------------------------
// Schedule editor
// ---------------------------------------------------------------------------

function openEditor() {
    const box = $('pk-schedule-form');
    const days = new Set(schedule?.weekdays || []);
    $('pk-weekdays').replaceChildren(...WEEKDAY_CHIPS.map((label, i) => {
        const chip = el('label', 'pk-chip pk-chip--day');
        const input = el('input');
        input.type = 'checkbox';
        input.value = String(i);
        input.checked = days.has(i);
        chip.append(input, el('span', '', label));
        return chip;
    }));
    $('pk-schedule-litres').value = String(schedule?.litres ?? 10);
    const hour = $('pk-schedule-hour');
    if (!hour.options.length) {
        for (let h = 0; h < 24; h++) hour.add(new Option(`${String(h).padStart(2, '0')}:00`, String(h)));
    }
    hour.value = String(schedule?.hour ?? 21);
    $('pk-schedule-error').hidden = true;
    box.hidden = false;
}

export function setupPlan({ saved }) {
    $('pk-schedule-edit').addEventListener('click', () => {
        const box = $('pk-schedule-form');
        if (box.hidden) openEditor(); else box.hidden = true;
    });
    $('pk-schedule-save').addEventListener('click', async () => {
        const weekdays = [...document.querySelectorAll('#pk-weekdays input:checked')].map(i => Number(i.value));
        const litres = Number($('pk-schedule-litres').value.replace(',', '.'));
        const hour = Number($('pk-schedule-hour').value);
        const error = $('pk-schedule-error');
        if (!weekdays.length || !(litres > 0)) {
            error.textContent = 'Elegí al menos un día y cuántos litros.';
            error.hidden = false;
            return;
        }
        const response = await fetch('/api/irrigation-schedule', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ weekdays, litres, hour }),
        });
        if (!response.ok) {
            error.textContent = 'No se pudo guardar.';
            error.hidden = false;
            return;
        }
        $('pk-schedule-form').hidden = true;
        saved();
    });
}
