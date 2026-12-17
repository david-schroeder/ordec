// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// Entry point for courses.html, the course map: the modules of all courses as
// a dependency graph, next to the module list (course-nav.js, which also
// tells the progress of each module) and the detail of the selected module.

import './course-nav.css';
import './courses.css';
import { SEL_KEY, esc, statusText, fetchCourseMap, renderModuleList, setupNavToggle } from './course-nav.js';
import { storageKey } from './course-state.js';

// Graph geometry: map.json positions modules on a grid of columns and rows.
// Modules less than a row apart are connected side to side, others from the
// bottom of one to the top of the other.
const COL = 150, ROW = 76, NODE_W = 140, NODE_H = 56, PAD = 16;
// Arrowheads: length and half width
const HEAD_L = 7, HEAD_W = 4;

setupNavToggle();
setupDetailResize();
const cmap = await fetchCourseMap();

// -- Rendering ---------------------------------------------------------------

let sel = localStorage.getItem(SEL_KEY);
if (!cmap.byId[sel]) {
    sel = cmap.nextStep()?.id ?? cmap.ordered[0].id;
}

function select(id) {
    sel = id;
    localStorage.setItem(SEL_KEY, id);
    render();
}

// Splits a title into at most two lines of about max characters.
function wrap(text, max) {
    const lines = [''];
    for (const w of text.split(' ')) {
        const cur = lines[lines.length - 1];
        if (cur && (cur + ' ' + w).length > max && lines.length < 2) {
            lines.push(w);
        } else {
            lines[lines.length - 1] = cur ? cur + ' ' + w : w;
        }
    }
    return lines;
}

function drawGraph() {
    const svg = document.getElementById('graph');
    const minX = Math.min(...cmap.modules.map(m => m.at[0]));
    const maxX = Math.max(...cmap.modules.map(m => m.at[0]));
    const maxY = Math.max(...cmap.modules.map(m => m.at[1]));
    const box = m => ({ x: PAD + (m.at[0] - minX) * COL, y: PAD + m.at[1] * ROW });
    const W = 2 * PAD + NODE_W + (maxX - minX) * COL, H = 2 * PAD + NODE_H + maxY * ROW;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.maxWidth = W + 'px';
    // Each edge is a line that ends where its arrowhead begins, and the
    // arrowhead up to the border of the node. The edges of the selected module
    // go on top.
    let s = '<g class="edges">', top = '';
    for (const m of cmap.modules) {
        const t = box(m);
        for (const r of m.requires) {
            const f = box(cmap.byId[r]);
            let line, head;
            if (Math.abs(cmap.byId[r].at[1] - m.at[1]) < 1) {
                const dir = f.x < t.x ? 1 : -1; // right or left
                const x1 = dir > 0 ? f.x + NODE_W : f.x, y1 = f.y + NODE_H / 2;
                const x2 = dir > 0 ? t.x : t.x + NODE_W, y2 = t.y + NODE_H / 2;
                const xe = x2 - dir * HEAD_L, xm = (x1 + xe) / 2;
                line = `M${x1} ${y1}C${xm} ${y1} ${xm} ${y2} ${xe} ${y2}`;
                head = `M${xe} ${y2 - HEAD_W}L${x2} ${y2}L${xe} ${y2 + HEAD_W}z`;
            } else {
                // Down, then sideways in the row above the target: an edge over
                // several rows runs past the nodes of the rows between.
                const x1 = f.x + NODE_W / 2, y1 = f.y + NODE_H, x2 = t.x + NODE_W / 2, y2 = t.y;
                const ye = y2 - HEAD_L;
                line = `M${x1} ${y1}C${x1} ${Math.max(y1 + 26, ye - ROW)} ${x2} ${ye - 20} ${x2} ${ye}`;
                head = `M${x2 - HEAD_W} ${ye}L${x2} ${y2}L${x2 + HEAD_W} ${ye}z`;
            }
            const isSel = (m.id === sel || r === sel);
            const edge = `<g class="edge${isSel ? ' sel' : m.optional ? ' opt' : ''}">`
                + `<path d="${line}"/><path class="head" d="${head}"/></g>`;
            if (isSel) {
                top += edge;
            } else {
                s += edge;
            }
        }
    }
    s += top + '</g>';
    for (const m of cmap.modules) {
        const { x, y } = box(m), st = cmap.status(m), p = cmap.progress(m);
        const cls = ['node', 'track-' + m.track, 'st-' + st, m.optional ? 'opt' : '',
            m.id === sel ? 'sel' : ''].join(' ');
        s += `<g class="${cls}" data-id="${m.id}" tabindex="0" role="button"
            aria-label="${esc(m.id + ' ' + m.title + ', ' + statusText[st])}">`;
        s += `<rect class="box" x="${x}" y="${y}" width="${NODE_W}" height="${NODE_H}" rx="6"/>`;
        const lines = wrap(m.title, 20);
        const ty = y + (lines.length === 1 ? 23 : 17);
        lines.forEach((line, i) => {
            s += `<text class="t-title" x="${x + NODE_W / 2}" y="${ty + i * 13}">${esc(line)}</text>`;
        });
        const sub = `${m.id} · ` + (st === 'planned' ? 'planned' : `${p.d}/${p.n} ${m.page ? 'labs' : 'lessons'}`);
        s += `<text class="t-sub" x="${x + NODE_W / 2}" y="${y + NODE_H - 12}">${esc(sub)}</text>`;
        if (p.n) {
            const bw = NODE_W - 24;
            s += `<rect class="bar" x="${x + 12}" y="${y + NODE_H - 6}" width="${bw}" height="3" rx="1.5"/>`;
            s += `<rect class="bar-done" x="${x + 12}" y="${y + NODE_H - 6}" width="${(bw * p.d / p.n).toFixed(1)}" height="3" rx="1.5"/>`;
        }
        if (['done', 'read', 'ready'].includes(st)) {
            s += `<circle class="mark-${st}" cx="${x + NODE_W - 9}" cy="${y + 9}" r="4"/>`;
        }
        s += '</g>';
    }
    svg.innerHTML = s;
    svg.querySelectorAll('.node').forEach(n => {
        n.addEventListener('click', () => select(n.dataset.id));
        n.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                select(n.dataset.id);
            }
        });
    });
}

function lessonList(lessons) {
    return '<ul class="units">' + lessons.map((l, i) => {
        const passed = cmap.lessonPassed(l);
        return `<li class="${passed ? 'passed' : ''}" title="${passed ? 'Passed' : 'Not passed yet'}">
            <span class="mark">${i + 1}</span>
            <a href="${esc(cmap.lessonUrl(l))}">${esc(l.title)}</a>
            ${l.guide ? '' : `<small>${esc(cmap.courses[l.course])}, lesson ${l.index + 1}</small>`}
        </li>`;
    }).join('') + '</ul>';
}

function drawDetail() {
    const m = cmap.byId[sel], st = cmap.status(m);
    // Modules as in the navigator, which select them on the map.
    const mods = (title, ids) => `<h3>${title}</h3><div class="mods">` + ids.map(id => {
        const r = cmap.byId[id];
        return `<button type="button" class="row track-${r.track} st-${cmap.status(r)}${r.optional ? ' opt' : ''}"
            data-id="${id}"><span class="id">${id}</span><span class="nm">${esc(r.title)}</span></button>`;
    }).join('') + '</div>';
    let h = `<span class="kind track-${m.track}">${esc(cmap.trackTitle[m.track])} · ${m.id}${m.optional ? ' · optional' : ''}</span>
        <h2>${esc(m.title)}</h2>
        <p class="summary">${esc(m.summary)}</p>`;
    if (m.requires.length) {
        h += mods('Builds on', m.requires);
    }
    if (st === 'planned') {
        h += '<p class="planned">Planned: this module has no lessons yet.</p>';
    } else {
        h += `<p class="acts"><a class="btn pri" href="${esc(cmap.moduleUrl(m))}">Start</a>
            <span class="st">${cmap.progressText(m)}</span></p>`;
        h += `<h3>${m.page ? 'Labs' : 'Lessons'}</h3>` + lessonList(m.lessons);
    }
    if (m.extra.length) {
        h += '<h3>Extra practice</h3><p class="note">Optional; not needed to complete the module.</p>'
            + lessonList(m.extra);
    }
    if (cmap.leadsTo[m.id]) {
        h += mods('Leads to', cmap.leadsTo[m.id]);
    }
    const detail = document.getElementById('detail');
    detail.innerHTML = h;
    detail.querySelectorAll('.mods .row').forEach(r => r.addEventListener('click', () => select(r.dataset.id)));
}

// The detail pane is resized by dragging its left border. Its limits are in
// courses.css; the width is kept.
function setupDetailResize() {
    const KEY = 'ordecCourseMap:detailWidth';
    const cm = document.querySelector('.cm'), handle = document.getElementById('detail-resize');
    const setWidth = w => cm.style.setProperty('--detail-width', w + 'px');
    const saved = Number(localStorage.getItem(KEY));
    if (saved) {
        setWidth(saved);
    }
    handle.onpointerdown = (e) => {
        handle.setPointerCapture(e.pointerId);
        document.body.classList.add('cm-resizing');
        handle.onpointermove = (e) => setWidth(cm.getBoundingClientRect().right - e.clientX);
    };
    handle.onpointerup = handle.onpointercancel = () => {
        handle.onpointermove = null;
        document.body.classList.remove('cm-resizing');
        // The width within the limits, so that the next drag starts from it
        const w = Math.round(handle.parentElement.getBoundingClientRect().width);
        setWidth(w);
        localStorage.setItem(KEY, w);
    };
}

function drawHeader() {
    const labs = cmap.modules.flatMap(m => [...m.lessons, ...m.extra]).filter(l => cmap.lessonPassed(l)).length;
    const pages = cmap.modules.filter(m => m.page);
    const planned = cmap.modules.filter(m => !m.lessons.length).length;
    document.getElementById('meter').textContent = `${labs} ${labs === 1 ? 'lab' : 'labs'} complete · `
        + `${pages.filter(m => cmap.pageRead(m)).length} of ${pages.length} modules read`;
    document.getElementById('eyebrow').textContent =
        `${cmap.modules.length} modules in ${cmap.tracks.length} tracks · ${planned} planned`;
    const next = cmap.nextStep();
    const cont = document.getElementById('continue');
    cont.disabled = !next;
    cont.title = next ? `${next.id} ${next.title}` : 'All modules complete or read';
    cont.onclick = () => {
        window.location.href = cmap.moduleUrl(next);
    };
}

function drawLegend() {
    const tracks = cmap.tracks.map(t =>
        `<span><i class="sw track-${t.id}"></i>${esc(t.title)}</span>`).join('');
    document.getElementById('legend').innerHTML = tracks
        + '<span><i class="sw opt"></i>Optional</span>'
        + '<span><i class="sw planned"></i>Planned</span>'
        + '<span><i class="dot"></i>Ready</span>'
        + '<span><i class="dot read"></i>Read</span>'
        + '<span><i class="dot done"></i>Complete</span>';
}

function render() {
    drawHeader();
    renderModuleList(document.getElementById('list'), cmap, { sel, onSelect: select });
    drawGraph();
    drawDetail();
}

drawLegend();
render();

// Progress written by course tabs open next to the map.
window.addEventListener('storage', (e) => {
    if (e.key && e.key.startsWith(storageKey(''))) {
        cmap.refresh(e.key.slice(storageKey('').length));
        render();
    }
});

// Theme toggle (the saved theme is applied by the inline script of
// courses.html, as on the landing page).
const themeBtn = document.querySelector('#theme-toggle');
function updateThemeBtn() {
    const dark = document.body.classList.contains('theme-dark');
    themeBtn.textContent = dark ? '☀' : '☾';
    themeBtn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
}
updateThemeBtn();
themeBtn.addEventListener('click', () => {
    const dark = !document.body.classList.contains('theme-dark');
    document.body.classList.toggle('theme-dark', dark);
    localStorage.setItem('ordecTheme', dark ? 'dark' : 'light');
    updateThemeBtn();
});
