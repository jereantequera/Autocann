/**
 * The watering sheet: litres, plan or plain water, and save.
 *
 * Everything is pre-filled — the litres from the last watering, the doses
 * from this week's plan — so the usual case is open, Guardar. A saved
 * watering can be taken back for a few seconds from the toast, which is
 * cheaper than asking "¿seguro?" before every save.
 */

import { doseLine, fmt, isoDate, itemsFor } from './pocket-format.js';

const $ = id => document.getElementById(id);
const UNDO_MS = 8000;

let today = null;
let onSaved = () => {};
let undoTimer = null;

export function setupWatering({ getToday, saved }) {
    onSaved = saved;
    const sheet = $('pk-sheet');

    $('pk-open-water').addEventListener('click', () => {
        today = getToday();
        prefill();
        sheet.showModal();
    });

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

function prefill() {
    $('pk-error').hidden = true;
    $('pk-litres').value = String(today?.litres ?? 1);
    const planHasItems = today && !today.water_only && (today.items || []).length;
    document.querySelector(`input[name=what][value=${planHasItems ? 'plan' : 'water'}]`).checked = true;
    document.querySelector('input[name=when][value="0"]').checked = true;
    for (const id of ['pk-ph', 'pk-ec', 'pk-notes']) $(id).value = '';
    renderDoses();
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

    const daysAgo = Number(document.querySelector('input[name=when]:checked').value);
    const body = {
        litres,
        items: itemsFor(what(), today),
        date: isoDate(new Date(), daysAgo),
        ph: numberOrNull('pk-ph'),
        ec: numberOrNull('pk-ec'),
        notes: $('pk-notes').value.trim(),
    };

    const button = $('pk-save');
    button.disabled = true;
    try {
        const response = await fetch('/api/irrigations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `El servidor contestó ${response.status}`);
        $('pk-sheet').close();
        toast(`Riego anotado: ${fmt(litres)} L`, data.irrigation_id);
        onSaved();
    } catch (e) {
        showError(`No se pudo guardar: ${e.message}`);
    } finally {
        button.disabled = false;
    }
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
