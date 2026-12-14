// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// Entry point for guide.html, the module pages of a course (course.json
// "guide", served by server.py course_guide). URL parameters (fragment):
// course=<name>, page=<file> or lesson=<file> (the page with that lab, and
// scrolls to it).
//
// A page is read in one of two modes. Interactive: the page asks, the reader
// works the answer out in a lab, then the page explains. Textbook: the page
// explains, and the labs are worked examples showing the lesson's solution.
// A page is one HTML fragment for both: elements with data-mode="interactive"
// or data-mode="textbook" exist in that mode only, everything else in both.
// Pages without textbook passages are interactive only.
//
// Custom elements of a page:
//
//   <ordec-lab lesson="f.ord" views="A().schematic; A().report?">
//                                    lab (guide-lab.js); the views are shown as
//                                    tabs, '?' marks one the reader has to write
//   <ordec-lab-place lesson="f.ord"> where that lab goes in textbook mode, if
//                                    not where it is
//   <ordec-labref file="f.ord" cap>  "lab 1.2", linked
//   <ordec-note ref="name">          ORDeC note, from guide/notes.html; open on
//                                    the first page that shows it, then folded
//   <ordec-reveal key=.. [lesson=..] [pred=..]>
//                                    section behind a gate; the slot="gate"
//                                    child is the gate text. Textbook mode has
//                                    no gates.
//   <ordec-predict key=.. answer=..> prediction buttons (data-p, data-verdict)
//   <ordec-quiz key=..>              .q blocks with data-answer, ol, .ex
//   <ordec-demo fn=..>               in-page demo, a function of demos.js
//   <ordec-view view=.. height=..>   static view, e.g. a schematic or a report
//   <a data-page="m2.html">          link to another page of the course
//
// Headings with data-step form the step list in the header; data-done names
// the reveal/quiz keys that mark the step done.
//
// The static views share one connection, whose source (guide.src) imports the
// course's reference module: they neither depend on nor rebuild with the labs.
//
// Progress is stored with the course state (course-state.js): lesson sources
// and passed lessons under lessons, and under guide: open (reveals), pred,
// quiz (answers), notes (note -> page that showed it first) and read (pages
// read to the end in textbook mode).

import './style.css'
import './guide.css';

import { initSession } from './auth.js';
import { initTheme } from './theme.js';
import { OrdecClient } from './client.js';
import { ViewEventBus } from './app.js';
import { schematicCss } from './schematic-css.js';
import { STORAGE_VERSION, storageKey, lessonStem, readCourseState } from './course-state.js';
import { InlineView } from './inline-view.js';
import { Lab } from './guide-lab.js';
import { plot } from './guide-plot.js';

const MODE_KEY = 'ordecGuideMode';

initTheme();
await initSession();

const $ = id => document.getElementById(id);
const body = $('body');
const params = new URLSearchParams(window.location.hash.substring(1));
window.addEventListener('hashchange', () => window.location.reload());
// A page restored from the back/forward cache has lost its connections.
window.addEventListener('pageshow', e => e.persisted && window.location.reload());

const response = await fetch('api/course?' + new URLSearchParams({ name: params.get('course') }));
if (!response.ok) {
    body.textContent = 'This course could not be loaded.';
    throw new Error(`Response status: ${response.status}`);
}
const course = await response.json();
const pages = course.guide.pages;
const lessonOf = file => course.lessons.find(l => l.file === file);

const pageIndex = Math.max(0, pages.findIndex(p => params.has('lesson')
    ? p.html.includes(`<ordec-lab lesson="${params.get('lesson')}"`)
    : p.file === params.get('page')));
const page = pages[pageIndex];
const hasTextbook = page.html.includes('data-mode="textbook"');

// -- Progress ----------------------------------------------------------------

let state;

// Changes the stored state through fn(state). It is read anew every time, so
// that pages of the same course open in several tabs keep each other's work.
function updateState(fn) {
    state = readCourseState(course.name)
        ?? { version: STORAGE_VERSION, currentLesson: 0, lessons: {} };
    const guide = state.guide = state.guide ?? {};
    for (const key of ['open', 'pred', 'quiz', 'notes', 'read']) {
        guide[key] = guide[key] ?? {};
    }
    fn(state);
    localStorage.setItem(storageKey(course.name), JSON.stringify(state));
}

function updateLesson(file, values) {
    updateState(s => {
        const stem = lessonStem(file);
        s.lessons[stem] = { ...s.lessons[stem], ...values };
    });
}

const lessonState = file => state.lessons[lessonStem(file)] ?? {};

// -- Page ----------------------------------------------------------------------

let mode;
let article;
let labs; // lesson file -> { el, lab (Lab or null), status }
let views = [];
let viewClient = null;
let observers = [];

const all = selector => [...article.querySelectorAll(selector)];
const keyed = (tag, key) => article.querySelector(`${tag}[key="${CSS.escape(key)}"]`);

function element(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstChild;
}

// Calls fn once when el first comes into sight.
function onceVisible(el, fn) {
    const observer = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) {
            observer.disconnect();
            fn();
        }
    });
    observer.observe(el);
    observers.push(observer);
}

// (Re)builds the page for a mode.
function build(newMode) {
    labs && Object.values(labs).forEach(l => l.lab?.destroy());
    views.forEach(v => v.destroy());
    observers.forEach(o => o.disconnect());
    observers = [];
    mode = newMode;
    labs = {};

    article = document.createElement('article');
    article.className = 'guide-module';
    article.innerHTML = page.html;
    all('[data-mode]').filter(el => el.dataset.mode !== mode).forEach(el => el.remove());
    all('ordec-lab-place').forEach(el => {
        const lab = article.querySelector(`ordec-lab[lesson="${CSS.escape(el.getAttribute('lesson'))}"]`);
        mode === 'textbook' ? el.replaceWith(lab) : el.remove();
    });
    body.replaceChildren(article);

    all('ordec-note').forEach(setupNote);
    all('ordec-lab').forEach(setupLab);
    all('ordec-labref').forEach(setupLabref);
    all('ordec-reveal').forEach(setupReveal);
    all('ordec-predict').forEach(setupPredict);
    all('ordec-quiz').forEach(setupQuiz);
    all('ordec-demo').forEach(el => demos[el.getAttribute('fn')](el, { plot }));
    all('a[data-page]').forEach(a => {
        a.href = '#' + new URLSearchParams({ course: course.name, page: a.dataset.page });
    });
    all('h2[data-step]').forEach(h => {
        h.id = h.id || 'step-' + h.dataset.step.toLowerCase().replace(/\W+/g, '-');
    });
    views = all('ordec-view').map(el => new InlineView(el, el.getAttribute('view'), {
        height: el.hasAttribute('height') ? el.getAttribute('height') + 'px' : null,
        onWanted: requestViews,
    }));
    viewClient?.registerResultViewers(views);
    if (mode === 'textbook') {
        onceVisible(all('.next').at(-1), () => updateState(s => {
            s.guide.read[page.file] = true;
        }));
    }

    $('mode').querySelectorAll('button').forEach(b => {
        b.setAttribute('aria-pressed', String(b.dataset.value === mode));
    });
    render();
}

// Switches the mode, staying at the step the reader is in.
function switchMode(newMode) {
    localStorage.setItem(MODE_KEY, newMode);
    const top = body.getBoundingClientRect().top;
    const passed = all('h2[data-step]')
        .filter(h => h.getBoundingClientRect().top < top + body.clientHeight / 2)
        .map(h => h.id);
    build(newMode);
    // A step that exists in one mode only falls back to the one before it.
    const id = passed.findLast(id => document.getElementById(id));
    if (id) {
        document.getElementById(id).scrollIntoView({ block: 'start' });
    } else {
        body.scrollTop = 0;
    }
}

// Requests the static views that came into sight; connects on first need.
function requestViews() {
    if (viewClient) {
        viewClient.requestViews();
        return;
    }
    viewClient = new OrdecClient('python', views, () => {}, null);
    // A bus of its own: static views do not act on the labs.
    viewClient.app = { eventBus: new ViewEventBus() };
    viewClient.src = course.guide.src;
    viewClient.connect();
}

// -- Elements --------------------------------------------------------------------

function setupNote(el) {
    const ref = el.getAttribute('ref');
    const note = notes.querySelector(`[data-note="${CSS.escape(ref)}"]`);
    const box = element(`<details class="box ordnote">
        <summary><b class="t">ORDeC note · ${note.dataset.title}</b></summary></details>`);
    box.append(...note.cloneNode(true).childNodes);
    box.open = (state.guide.notes[ref] ?? page.file) === page.file;
    el.replaceWith(box);
    if (!state.guide.notes[ref]) {
        onceVisible(box, () => updateState(s => { s.guide.notes[ref] ??= page.file; }));
    }
}

function labNumber(file) {
    const files = [...page.html.matchAll(/<ordec-lab lesson="([^"]+)"/g)].map(m => m[1]);
    return `${pageIndex}.${files.indexOf(file) + 1}`;
}

function setupLabref(el) {
    const file = el.getAttribute('file');
    const a = element('<a href="#"></a>');
    a.textContent = (el.hasAttribute('cap') ? 'Lab ' : 'lab ') + labNumber(file);
    a.onclick = (e) => {
        e.preventDefault();
        labs[file].el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    el.replaceWith(a);
}

function setupLab(el) {
    const file = el.getAttribute('lesson');
    const lesson = lessonOf(file);
    const textbook = (mode === 'textbook');
    const entry = labs[file] = { el, lab: null, status: null };

    const intro = document.createElement('div');
    intro.className = 'lab-body';
    intro.append(...el.childNodes);
    const header = element('<header><span></span><small></small></header>');
    header.firstChild.textContent = (textbook ? 'Worked example · ' : `Lab ${labNumber(file)} · `)
        + lesson.title;
    const live = element('<div class="lab-live" hidden></div>');
    const row = element(`<div class="openrow">
        <button class="btn pri start" type="button">Start lab</button>
        <button class="btn small reset" type="button"></button>
        <button class="btn small copy" type="button" title="Opens a copy of this code in the full ORDeC workspace, in a new tab. Changes there do not affect this lab.">Open a copy in the workspace</button>
        <span></span></div>`);
    row.querySelector('.start').onclick = () => startLab(file);
    const reset = row.querySelector('.reset');
    const initial = textbook ? lesson.solution : lesson.src;
    reset.textContent = textbook ? 'Undo changes' : 'Start over';
    reset.onclick = () => {
        if (textbook || window.confirm('Discard your code of this lab and start over?')) {
            entry.lab.setSrc(initial);
        }
    };
    row.querySelector('.copy').onclick = () => openWorkspace(entry.lab.src, lesson.srctype);
    el.append(header, intro, live, row);
    if (textbook) {
        onceVisible(el, () => startLab(file));
    }
}

// A worked example starts from the solution and can be changed, but nothing
// of it is kept: the reader's own work belongs to the interactive mode.
function startLab(file) {
    const entry = labs[file], lesson = lessonOf(file);
    const textbook = (mode === 'textbook');
    const live = entry.el.querySelector('.lab-live');
    live.hidden = false;
    entry.status = 'busy';
    entry.lab = new Lab(live, {
        lesson,
        src: textbook ? lesson.solution : (lessonState(file).src ?? lesson.src),
        views: entry.el.getAttribute('views').split(';').map(v => v.trim()),
        onEdit: (src) => textbook || updateLesson(file, { src }),
        onStatus: (status) => {
            entry.status = status;
            if (status === 'pass' && !textbook && !lessonState(file).passed) {
                updateLesson(file, { passed: true });
            }
            render();
        },
    });
    render();
}

// Hands the source to the workspace (app.html) the way a restarted session
// does (popRestoreData in main.js): the new tab starts with a copy of this
// tab's sessionStorage.
function openWorkspace(src, srctype) {
    sessionStorage.setItem('ordecRestore', JSON.stringify({ src, srctype }));
    window.open('app.html', '_blank');
    sessionStorage.removeItem('ordecRestore');
}

function setupReveal(el) {
    const gateText = el.querySelector(':scope > [slot="gate"]');
    gateText?.remove();
    if (mode === 'textbook') {
        el.replaceWith(...el.childNodes);
        return;
    }
    const gate = element(`<div class="gate"><div class="row">
        <button class="btn" type="button"></button><span class="gate-note"></span>
        </div></div>`);
    gateText && gate.prepend(gateText);
    gate.querySelector('button').onclick = () => {
        updateState(s => { s.guide.open[el.getAttribute('key')] = true; });
        render();
        el.section.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    const section = element('<section class="revealed" hidden><span class="tag"></span></section>');
    section.firstChild.textContent = el.getAttribute('tag') || 'Reveal';
    section.append(...el.childNodes);
    el.append(gate, section);
    el.gate = gate;
    el.section = section;
}

function setupPredict(el) {
    const key = el.getAttribute('key');
    el.querySelectorAll('button[data-p]').forEach(b => {
        b.classList.add('pred');
        b.type = 'button';
        b.onclick = () => {
            if (!predLocked(key)) {
                updateState(s => { s.guide.pred[key] = b.dataset.p; });
                render();
            }
        };
    });
}

// A prediction is final once a reveal depending on it is open.
function predLocked(key) {
    return all(`ordec-reveal[pred="${CSS.escape(key)}"]`)
        .some(r => state.guide.open[r.getAttribute('key')]);
}

function setupQuiz(el) {
    const key = el.getAttribute('key');
    el.querySelectorAll('.q').forEach((q, i) => {
        const opts = element('<div class="opts"></div>');
        q.querySelectorAll(':scope > ol > li').forEach((li, j) => {
            const b = element('<button type="button"></button>');
            b.append(...li.childNodes);
            b.onclick = () => {
                updateState(s => { (s.guide.quiz[key] ??= {})[i] = j; });
                render();
            };
            opts.appendChild(b);
        });
        q.querySelector(':scope > ol').replaceWith(opts);
    });
}

// -- Rendering of the state --------------------------------------------------------

function render() {
    Object.keys(labs).forEach(renderLab);
    all('ordec-reveal').forEach(renderReveal);
    all('ordec-predict').forEach(renderPredict);
    all('ordec-quiz').forEach(renderQuiz);
    renderSteps();
}

function renderLab(file) {
    const { el, lab, status } = labs[file];
    const { passed, src } = lessonState(file);
    const textbook = (mode === 'textbook');
    el.querySelector(':scope > header small').textContent =
        lab ? { busy: 'checking…', pass: textbook ? 'all checks pass' : 'solved',
            fail: textbook ? 'changed: not all checks pass' : 'not solved yet', error: 'error' }[status]
        : textbook ? '' : passed ? 'solved' : src === undefined ? 'not started' : 'started';
    el.classList.toggle('lab-started', Boolean(lab));
    el.classList.toggle('lab-passed', lab ? status === 'pass' : Boolean(passed) && !textbook);
    const start = el.querySelector('.openrow .start');
    start.hidden = Boolean(lab) || textbook;
    start.textContent = src === undefined ? 'Start lab' : 'Continue lab';
    el.querySelector('.openrow .reset').hidden = !lab;
    el.querySelector('.openrow .copy').hidden = !lab;
    el.querySelector('.openrow span').textContent = !lab ? ''
        : textbook ? 'You can change the code; changes here are not kept.'
        : 'Your code is kept in this browser.';
}

function renderReveal(el) {
    const open = Boolean(state.guide.open[el.getAttribute('key')]);
    const pred = el.getAttribute('pred');
    el.gate.hidden = open;
    el.section.hidden = !open;
    if (open) {
        const verdict = el.section.querySelector('.verdict');
        if (verdict && pred) {
            verdict.innerHTML = keyed('ordec-predict', pred).querySelector(
                `button[data-p="${CSS.escape(state.guide.pred[pred] ?? '')}"]`)?.dataset.verdict ?? '';
        }
        return;
    }
    const button = el.gate.querySelector('button');
    const note = el.gate.querySelector('.gate-note');
    const lesson = el.getAttribute('lesson');
    const needsPred = Boolean(pred && !state.guide.pred[pred]);
    const ready = !needsPred && (!lesson || lessonState(lesson).passed);
    button.disabled = needsPred;
    button.className = (ready || needsPred) ? 'btn pri' : 'btn';
    button.textContent = (ready || needsPred)
        ? el.getAttribute('open-label') || 'Show the reveal' : 'Show it anyway';
    note.textContent = needsPred ? el.getAttribute('pred-hint') || 'Pick an answer above first.'
        : !lesson ? '' : ready ? 'The lab is solved.' : 'The lab is not solved yet.';
}

function renderPredict(el) {
    const key = el.getAttribute('key'), answer = el.getAttribute('answer');
    const chosen = state.guide.pred[key], locked = predLocked(key);
    el.querySelectorAll('button[data-p]').forEach(b => {
        const p = b.dataset.p;
        b.setAttribute('aria-pressed', String(p === chosen));
        b.classList.toggle('right', locked && p === answer);
        b.classList.toggle('wrong', locked && p !== answer && p === chosen);
    });
}

function renderQuiz(el) {
    const answers = state.guide.quiz[el.getAttribute('key')] ?? {};
    el.querySelectorAll('.q').forEach((q, i) => {
        const chosen = answers[i], answer = Number(q.dataset.answer);
        q.querySelectorAll('.opts button').forEach((b, j) => {
            b.classList.toggle('ok', chosen !== undefined && j === answer);
            b.classList.toggle('no', j === chosen && j !== answer);
        });
        const ex = q.querySelector('.ex');
        if (ex) {
            ex.hidden = (chosen === undefined);
        }
    });
}

function keyDone(key) {
    const quiz = keyed('ordec-quiz', key);
    return quiz ? Object.keys(state.guide.quiz[key] ?? {}).length === quiz.querySelectorAll('.q').length
        : Boolean(state.guide.open[key]);
}

function renderSteps() {
    $('steps').replaceChildren(...all('h2[data-step]').map(h => {
        const li = element('<li><a href="#"></a></li>');
        li.firstChild.textContent = h.dataset.step;
        li.firstChild.onclick = (e) => {
            e.preventDefault();
            h.scrollIntoView({ block: 'start' });
        };
        const done = (h.dataset.done ?? '').split(/\s+/).filter(Boolean);
        li.classList.toggle('done', done.length > 0 && done.every(keyDone));
        li.classList.toggle('opt', h.hasAttribute('data-optional'));
        return li;
    }));
}

// -- Start -------------------------------------------------------------------------

for (const css of [await schematicCss, course.guide.css]) {
    const style = document.createElement('style');
    style.textContent = css;
    // Before the bundled stylesheets, as in main.js.
    document.head.prepend(style);
}
const notes = document.createElement('template').content;
notes.append(element(`<div>${course.guide.notes}</div>`));

// demos.js is part of the course package, as trusted as the frontend itself.
const demosUrl = URL.createObjectURL(new Blob([course.guide.js], { type: 'text/javascript' }));
const demos = await import(/* @vite-ignore */ demosUrl);
URL.revokeObjectURL(demosUrl);

// Redraw the demo plots when their size or the theme changes.
const redraw = () => body.querySelectorAll('canvas').forEach(cv => cv._o && plot(cv, cv._o));
new ResizeObserver(redraw).observe(body);
new MutationObserver(redraw).observe(document.body, { attributes: true, attributeFilter: ['class'] });

document.title = `${page.title} · ORDeC`;
$('title').textContent = page.title;
$('mode').hidden = !hasTextbook;
$('mode').querySelectorAll('button').forEach(b => {
    b.onclick = () => b.dataset.value !== mode && switchMode(b.dataset.value);
});

updateState(() => {});
build(hasTextbook && localStorage.getItem(MODE_KEY) === 'textbook' ? 'textbook' : 'interactive');
if (params.has('lesson')) {
    labs[params.get('lesson')]?.el.scrollIntoView({ block: 'start' });
}

// For automated browser tests and debugging.
window.ordecGuide = { labs: () => labs, mode: () => mode };
