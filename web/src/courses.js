// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// Entry point for courses.html, the course map: the modules of all courses as
// a dependency graph (src/ordec/courses/map.json, served with resolved lessons
// by /api/coursemap). The map tells two kinds of progress apart, as recorded by
// the courses themselves (course-state.js): labs completed, and module pages
// read. A module is complete once all its labs (or lessons) have passed.
// Nothing is locked: the map only recommends an order.

import './courses.css';
import { storageKey, lessonStem, readCourseState } from './course-state.js';

const SEL_KEY = 'ordecCourseMap:sel';
// Graph geometry: map.json positions modules on a grid of columns and rows.
const COL = 150, ROW = 76, NODE_W = 140, NODE_H = 56, PAD = 16;

const esc = s => String(s).replace(/[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const res = await fetch('api/coursemap');
const cmap = await res.json();
const byId = Object.fromEntries(cmap.modules.map(m => [m.id, m]));
const trackTitle = Object.fromEntries(cmap.tracks.map(t => [t.id, t.title]));
// Map order (row by row): the order of the list and of Continue.
const ordered = cmap.modules.slice().sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]);
const leadsTo = {};
cmap.modules.forEach(m => m.requires.forEach(r => (leadsTo[r] = leadsTo[r] || []).push(m.id)));

// -- Progress ----------------------------------------------------------------

const courseStates = {};
function courseState(course) {
    if (!(course in courseStates)) {
        courseStates[course] = readCourseState(course);
    }
    return courseStates[course];
}

function lessonPassed(l) {
    return Boolean(courseState(l.course)?.lessons?.[lessonStem(l.file)]?.passed);
}

// Whether the module page has been read (guide.js), and whether some of it has.
function pageRead(m) {
    return Boolean(m.page && courseState(m.page.course)?.guide?.read?.[m.page.file]);
}

function partlyRead(m) {
    const sections = m.page && courseState(m.page.course)?.guide?.sections?.[m.page.file];
    return Object.keys(sections || {}).length > 0;
}

function progress(m) {
    return { d: m.lessons.filter(lessonPassed).length, n: m.lessons.length };
}

// 'planned' (no lessons yet), 'done' (all labs passed), 'read' (but not done),
// 'started', 'ready' (all prerequisites done or read) or 'later'. Planned
// prerequisites do not hold a module back.
function status(m) {
    if (!m.lessons.length) {
        return 'planned';
    }
    const p = progress(m);
    if (p.d === p.n) {
        return 'done';
    }
    if (pageRead(m)) {
        return 'read';
    }
    if (p.d > 0 || partlyRead(m)) {
        return 'started';
    }
    return m.requires.every(r => ['done', 'read', 'planned'].includes(status(byId[r])))
        ? 'ready' : 'later';
}

const statusText = { planned: 'planned', done: 'complete', read: 'read', started: 'in progress',
    ready: 'ready', later: 'prerequisites open' };

// "1 of 2 labs complete · read"
function progressText(m) {
    const p = progress(m), st = status(m);
    return `${p.d} of ${p.n} ${m.page ? 'labs' : 'lessons'} complete`
        + (pageRead(m) ? ' · read' : partlyRead(m) ? ' · partly read'
            : ['ready', 'later'].includes(st) ? ` · ${statusText[st]}` : '');
}

function lessonUrl(l) {
    return (l.guide ? 'guide.html#' : 'app.html#')
        + new URLSearchParams({ course: l.course, lesson: l.file });
}

// Where to go on in module m: the first open lesson, or the module page if no
// lesson is passed yet (its labs come after the question and the demo).
function moduleUrl(m) {
    if (m.page && !progress(m).d) {
        return 'guide.html#' + new URLSearchParams({ course: m.page.course, page: m.page.file });
    }
    return lessonUrl(m.lessons.find(l => !lessonPassed(l)) ?? m.lessons[0]);
}

// The module Continue leads to: a started module first, then a
// ready one, required modules before optional ones. Modules that are complete
// or read are left behind.
function nextStep() {
    for (const want of [['started', false], ['ready', false], ['started', true], ['ready', true]]) {
        const m = ordered.find(m => status(m) === want[0] && Boolean(m.optional) === want[1]);
        if (m) {
            return m;
        }
    }
    return null;
}

// -- Rendering ---------------------------------------------------------------

let sel = localStorage.getItem(SEL_KEY);
if (!byId[sel]) {
    sel = nextStep()?.id ?? ordered[0].id;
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
    let s = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5"
        markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10z" class="arrowhead"/></marker></defs><g class="edges">`;
    for (const m of cmap.modules) {
        const t = box(m);
        for (const r of m.requires) {
            const f = box(byId[r]);
            let d;
            if (byId[r].at[1] === m.at[1]) {
                // Same row: side to side.
                const right = f.x < t.x;
                d = `M${right ? f.x + NODE_W : f.x} ${f.y + NODE_H / 2}H${right ? t.x : t.x + NODE_W}`;
            } else {
                const x1 = f.x + NODE_W / 2, y1 = f.y + NODE_H, x2 = t.x + NODE_W / 2, y2 = t.y;
                d = `M${x1} ${y1}C${x1} ${y1 + 26} ${x2} ${y2 - 26} ${x2} ${y2}`;
            }
            const cls = (m.id === sel || r === sel) ? 'edge sel' : (m.optional ? 'edge opt' : 'edge');
            s += `<path class="${cls}" d="${d}" marker-end="url(#arrow)"/>`;
        }
    }
    s += '</g>';
    for (const m of cmap.modules) {
        const { x, y } = box(m), st = status(m), p = progress(m);
        const cls = ['node', 'track-' + m.track, 'st-' + st, m.optional ? 'opt' : '',
            m.id === sel ? 'sel' : ''].join(' ');
        s += `<g class="${cls}" data-id="${m.id}" tabindex="0" role="button"
            aria-label="${esc(m.id + ' ' + m.title + ', ' + statusText[st])}">`;
        s += `<rect class="box" x="${x}" y="${y}" width="${NODE_W}" height="${NODE_H}" rx="7"/>`;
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

function drawList() {
    let h = '';
    for (const t of cmap.tracks) {
        h += `<h2>${esc(t.title)}</h2>`;
        for (const m of ordered.filter(m => m.track === t.id)) {
            const st = status(m), p = progress(m);
            h += `<button type="button" class="row track-${m.track} st-${st}${m.optional ? ' opt' : ''}${m.id === sel ? ' sel' : ''}" data-id="${m.id}">
                <span class="id">${m.id}</span>
                <span class="nm">${esc(m.title)}${st === 'ready' ? '<i class="dot" title="Ready"></i>' : st === 'read' ? '<i class="dot read" title="Read"></i>' : ''}</span>
                <span class="ct">${st === 'planned' ? 'planned' : `${p.d}/${p.n}`}</span>
                <span class="pb"><i style="width:${p.n ? (100 * p.d / p.n).toFixed(1) : 0}%"></i></span>
            </button>`;
        }
    }
    const list = document.getElementById('list');
    list.innerHTML = h;
    list.querySelectorAll('.row').forEach(b => b.addEventListener('click', () => select(b.dataset.id)));
}

function lessonList(lessons) {
    return '<ul class="units">' + lessons.map(l => {
        const passed = lessonPassed(l);
        return `<li class="${passed ? 'passed' : ''}">
            <span class="mark" aria-label="${passed ? 'passed' : 'open'}">${passed ? '✓' : ''}</span>
            <a href="${esc(lessonUrl(l))}">${esc(l.title)}</a>
            ${l.guide ? '' : `<small>${esc(cmap.courses[l.course])}, lesson ${l.index + 1}</small>`}
        </li>`;
    }).join('') + '</ul>';
}

function drawDetail() {
    const m = byId[sel], st = status(m);
    const link = id => `<a href="#" data-id="${id}">${id} ${esc(byId[id].title)}</a>`;
    let h = `<span class="kind track-${m.track}">${esc(trackTitle[m.track])} · ${m.id}${m.optional ? ' · optional' : ''}</span>
        <h2>${esc(m.title)}</h2>
        <p class="summary">${esc(m.summary)}</p>`;
    if (m.requires.length) {
        h += `<p class="rel">Builds on ${m.requires.map(link).join(', ')}.</p>`;
    }
    if (leadsTo[m.id]) {
        h += `<p class="rel">Leads to ${leadsTo[m.id].map(link).join(', ')}.</p>`;
    }
    if (st === 'planned') {
        h += '<p class="planned">Planned: this module has no lessons yet.</p>';
    } else {
        const label = { done: 'Review', read: 'Open', started: 'Continue', ready: 'Start', later: 'Start anyway' }[st];
        h += `<p class="acts"><a class="cm-btn pri" href="${esc(moduleUrl(m))}">${label}</a>
            <span class="st">${progressText(m)}</span></p>`;
        h += `<h3>${m.page ? 'Labs' : 'Lessons'}</h3>` + lessonList(m.lessons);
    }
    if (m.extra.length) {
        h += '<h3>Extra practice</h3><p class="note">Optional; not needed to complete the module.</p>'
            + lessonList(m.extra);
    }
    const detail = document.getElementById('detail');
    detail.innerHTML = h;
    detail.querySelectorAll('a[data-id]').forEach(a => a.addEventListener('click', (e) => {
        e.preventDefault();
        select(a.dataset.id);
    }));
}

function drawHeader() {
    const labs = cmap.modules.flatMap(m => [...m.lessons, ...m.extra]).filter(lessonPassed).length;
    const pages = cmap.modules.filter(m => m.page);
    const planned = cmap.modules.filter(m => !m.lessons.length).length;
    document.getElementById('meter').textContent = `${labs} ${labs === 1 ? 'lab' : 'labs'} complete · `
        + `${pages.filter(pageRead).length} of ${pages.length} modules read`;
    document.getElementById('eyebrow').textContent =
        `${cmap.modules.length} modules in ${cmap.tracks.length} tracks · ${planned} planned`;
    const next = nextStep();
    const cont = document.getElementById('continue');
    cont.disabled = !next;
    cont.title = next ? `${next.id} ${next.title}` : 'All modules complete or read';
    cont.onclick = () => {
        window.location.href = moduleUrl(next);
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
    drawList();
    drawGraph();
    drawDetail();
}

drawLegend();
render();

// Progress written by course tabs open next to the map.
window.addEventListener('storage', (e) => {
    if (e.key && e.key.startsWith(storageKey(''))) {
        delete courseStates[e.key.slice(storageKey('').length)];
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
