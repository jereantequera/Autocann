/**
 * The watering sheet: litres, plan or plain water, and save.
 *
 * Everything is pre-filled — the litres from the last watering, the doses
 * from this week's plan — so the usual case is open, Guardar. A saved
 * watering can be taken back for a few seconds from the toast, which is
 * cheaper than asking "¿seguro?" before every save.
 *
 * The sheet opens from two places: "Anotar otro riego", pre-filled from this
 * week's plan, and a projected watering's "Cambiar algo", pre-filled from that
 * watering (its date, litres and doses). A projected watering confirmed as is
 * skips the sheet and goes straight through postWatering().
 */

import { daysSince, doseLine, fmt, isoDate, itemsFor, shortDate } from './pocket-format.js';

const $ = id => document.getElementById(id);
const UNDO_MS = 8000;

let today = null;      // what the sheet is pre-filled from: litres, items, water_only
let customDate = null; // a date further back than anteayer, when one was handed in
let onSaved = () => {};
let undoTimer = null;

export function setupWatering({ getToday, saved }) {
    onSaved = saved;
    const sheet = $('pk-sheet');

    $('pk-open-water').addEventListener('click', () => openSheet(getToday()));

    document.querySelectorAll('.pk-step').forEach(button => {
        button.addEventListener('click', () => {
            const input = $('pk-litres');
            const next = Math.max(0.5, (Number(input.value) || 0) + Number(button.dataset.step));
            input.value = String(Math.round(next * 10) / 10);
            renderDoses();
        });
    });
    $('pk-litres').addEventListener('input', renderDoses);
    document.querySelectorAll('input[name=what]').forEach(r => r.addEventListener('change', renderDoses));
    $('pk-save').addEventListener('click', save);
    $('pk-undo').addEventListener('click', undo);
}

/**
 * Open the sheet pre-filled from `source`: litres, items and water_only, as
 * /api/feeding/today and each projected watering both carry them, and an
 * optional `date` (YYYY-MM-DD) for a watering that was not today.
 */
export function openSheet(source) {
    today = source;
    $('pk-error').hidden = true;
    $('pk-litres').value = String(today?.litres ?? 1);
    const planHasItems = today && !today.water_only && (today.items || []).length;
    document.querySelector(`input[name=what][value=${planHasItems ? 'plan' : 'water'}]`).checked = true;
    for (const id of ['pk-ph', 'pk-ec', 'pk-notes']) $(id).value = '';
    selectDate(source?.date);
    renderDoses();
    $('pk-sheet').showModal();
}

function selectDate(date) {
    const custom = $('pk-when-custom');
    customDate = null;
    custom.hidden = true;
    const back = date ? daysSince(date, new Date()) : 0;
    if (back >= 0 && back <= 2) {
        document.querySelector(`input[name=when][value="${back}"]`).checked = true;
        return;
    }
    customDate = date;
    $('pk-when-custom-label').textContent = shortDate(date, new Date());
    custom.hidden = false;
    custom.querySelector('input').checked = true;
}

function what() {
    return document.querySelector('input[name=what]:checked')?.value || 'water';
}

function renderDoses() {
    const list = $('pk-doses');
    const litres = Number($('pk-litres').value) || 0;
    const items = itemsFor(what(), today);
    list.innerHTML = items.map(item => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = item.name;
        const dose = document.createElement('span');
        dose.textContent = doseLine(item, litres);
        li.append(name, dose);
        return li.outerHTML;
    }).join('');
    list.hidden = !items.length;
}

function numberOrNull(id) {
    const raw = $(id).value.trim().replace(',', '.');
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
}

async function save() {
    const litres = Number($('pk-litres').value.replace(',', '.'));
    if (!(litres > 0)) return showError('Poné cuántos litros regaste.');

    const when = document.querySelector('input[name=when]:checked').value;
    const body = {
        litres,
        items: itemsFor(what(), today),
        date: when === 'custom' && customDate ? customDate : isoDate(new Date(), Number(when)),
        ph: numberOrNull('pk-ph'),
        ec: numberOrNull('pk-ec'),
        notes: $('pk-notes').value.trim(),
    };

    const button = $('pk-save');
    button.disabled = true;
    try {
        await postWatering(body);
        $('pk-sheet').close();
    } catch (e) {
        showError(`No se pudo guardar: ${e.message}`);
    } finally {
        button.disabled = false;
    }
}

/** Store a watering, announce it with the undo toast, and refresh. Throws on failure. */
export async function postWatering(body) {
    const response = await fetch('/api/irrigations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `El servidor contestó ${response.status}`);
    toast(`Riego anotado: ${fmt(body.litres)} L`, data.irrigation_id);
    onSaved();
    return data.irrigation_id;
}

function showError(text) {
    const box = $('pk-error');
    box.textContent = text;
    box.hidden = false;
}

function toast(text, irrigationId) {
    const box = $('pk-toast');
    $('pk-toast-text').textContent = text;
    box.dataset.id = irrigationId || '';
    $('pk-undo').hidden = !irrigationId;
    box.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { box.hidden = true; }, UNDO_MS);
}

async function undo() {
    const box = $('pk-toast');
    const id = box.dataset.id;
    if (!id) return;
    clearTimeout(undoTimer);
    const response = await fetch(`/api/irrigations/${encodeURIComponent(id)}`, { method: 'DELETE' });
    box.dataset.id = '';
    $('pk-undo').hidden = true;
    $('pk-toast-text').textContent = response.ok ? 'Riego borrado.' : 'No se pudo borrar; hacelo desde el panel.';
    undoTimer = setTimeout(() => { box.hidden = true; }, 3000);
    onSaved();
}
