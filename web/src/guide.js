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
//   <ordec-note ref="name">          ORDeC note, from courses/notes.html; open on
//                                    the first page that shows it, then folded
//   <ordec-reveal key=.. [lesson=..] [pred=..]>
//                                    section behind a gate; the slot="gate"
//                                    child is the gate text. Textbook mode has
//                                    no gates.
//   <ordec-predict key=.. answer=..> prediction buttons (data-p, data-verdict)
//   <ordec-quiz key=..>              .q blocks with data-answer, ol, .ex
//   <ordec-view view=.. height=..>   static view, e.g. a schematic or a report.
//                                    All figures, curves and result tables are
//                                    such views; pages contain no drawings or
//                                    typed-in results.
//   <a data-page="m2.html">          link to another page of the course
//   <div class="next">               end of the page, leads to the next module
//
// Headings with data-step start a section and form the steps of the page in
// the navigator (course-nav.js), below the page's module of the course map.
// data-key names the section for the stored progress; the headings of the two
// modes for the same section share it. data-lesson is the lab that the section
// is about, if any.
//
// Whatever the reader opens or answers can be undone: a lab closed, a reveal
// hidden, a prediction or the answers of a quiz cleared. Progress that has
// been made stays: a section read stays read.
//
// A section is read once its end has been in sight for READ_MS or, if it has a
// reveal, once that is open. It is done once its lab is solved or its quiz
// answered; a section with neither can only be read. A page is read once no
// section but the optional ones is left untouched.
//
// The static views share one connection, whose source (guide.src) imports the
// course's reference module: they neither depend on nor rebuild with the labs.
//
// Progress is stored with the course state (course-state.js): lesson sources
// and passed lessons under lessons, and under guide: open (reveals), pred,
// quiz (answers), notes (note -> page that showed it first), sections (page ->
// keys of the sections read) and read (pages read).

import './style.css'
import './course-nav.css';
import './guide.css';

import { initSession } from './auth.js';
import { initTheme } from './theme.js';
import { OrdecClient } from './client.js';
import { ViewEventBus } from './app.js';
import { schematicCss } from './schematic-css.js';
import { STORAGE_VERSION, storageKey, lessonStem, readCourseState } from './course-state.js';
import { InlineView } from './inline-view.js';
import { Lab } from './guide-lab.js';
import { fetchCourseMap, renderModuleList, setupNavToggle } from './course-nav.js';

const MODE_KEY = 'ordecGuideMode';
const READ_MS = 5000; // time that the end of a section must be in sight

initTheme();
setupNavToggle();
await initSession();

const $ = id => document.getElementById(id);
const body = $('body');
const params = new URLSearchParams(window.location.hash.substring(1));
window.addEventListener('hashchange', () => {
    // Firefox restores the scroll position of body on a reload.
    body.scrollTop = 0;
    window.location.reload();
});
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

const page = pages.find(p => params.has('lesson')
    ? p.html.includes(`<ordec-lab lesson="${params.get('lesson')}"`)
    : p.file === params.get('page')) ?? pages[0];
const hasTextbook = page.html.includes('data-mode="textbook"');

// The course map, for the navigator. Without it, the navigator shows the
// steps only.
const cmap = await fetchCourseMap().catch((e) => {
    console.error('Failed to load the course map:', e);
    return null;
});
const mapModule = cmap?.moduleOfPage(course.name, page.file);

// -- Progress ----------------------------------------------------------------

let state;

// Changes the stored state through fn(state). It is read anew every time, so
// that pages of the same course open in several tabs keep each other's work.
function updateState(fn) {
    state = readCourseState(course.name)
        ?? { version: STORAGE_VERSION, currentLesson: 0, lessons: {} };
    const guide = state.guide = state.guide ?? {};
    for (const key of ['open', 'pred', 'quiz', 'notes', 'sections', 'read']) {
        guide[key] = guide[key] ?? {};
    }
    guide.sections[page.file] = guide.sections[page.file] ?? {};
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

// Calls fn once when el has come into sight and stayed there for ms.
function onceVisible(el, fn, ms = 0) {
    let timer;
    const observer = new IntersectionObserver((entries) => {
        clearTimeout(timer);
        if (entries.at(-1).isIntersecting) {
            timer = setTimeout(() => {
                // The page may have been rebuilt for the other mode.
                if (el.isConnected) {
                    observer.disconnect();
                    fn();
                }
            }, ms);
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
    article.className = 'guide-module' + (mapModule ? ' track-' + mapModule.track : '');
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
    all('h2[data-step]').forEach(setupSection);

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

// -- Sections --------------------------------------------------------------------

// The elements of the section that heading h starts.
function inSection(h, selector) {
    const found = all(`h2[data-step], ${selector}`);
    const start = found.indexOf(h) + 1;
    const end = found.findIndex((el, i) => i >= start && el.matches('h2[data-step]'));
    return found.slice(start, end < 0 ? undefined : end);
}

function markRead(h) {
    updateState(s => { s.guide.sections[page.file][h.dataset.key] = true; });
}

function setupSection(h) {
    const headings = all('h2[data-step]');
    const next = headings[headings.indexOf(h) + 1] ?? all('.next').at(-1);
    const end = element('<div class="section-end"></div>');
    next.before(end);
    onceVisible(end, () => {
        // Behind a closed reveal, there is more to read.
        if (inSection(h, 'ordec-reveal').every(revealOpen)) {
            markRead(h);
            render();
        }
    }, READ_MS);
}

// Progress of a section: null, 'read' or 'done', and its description.
function sectionProgress(h) {
    const quiz = inSection(h, 'ordec-quiz')[0];
    const lesson = h.dataset.lesson;
    if (lesson && lessonState(lesson).passed) {
        return ['done', 'lab solved'];
    }
    if (quiz && quizAnswered(quiz)) {
        return ['done', 'all questions answered'];
    }
    if (!state.guide.sections[page.file][h.dataset.key]) {
        return [null, 'not read yet'];
    }
    return ['read', lesson ? 'solution read, lab not solved'
        : quiz ? 'read, not all questions answered' : 'read'];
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
    return `${page.number}.${files.indexOf(file) + 1}`;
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
    const header = element('<header><span class="k"></span><b></b><small></small></header>');
    header.querySelector('.k').textContent = textbook ? 'Worked example' : `Lab ${labNumber(file)}`;
    header.querySelector('b').textContent = lesson.title;
    const live = element('<div class="lab-live" hidden></div>');
    const row = element(`<div class="openrow">
        <button class="btn pri start" type="button">Start lab</button>
        <button class="btn small reset" type="button"></button>
        <button class="btn small copy" type="button" title="Opens a copy of this code in the full ORDeC workspace, in a new tab. Changes there do not affect this lab.">Open a copy in the workspace</button>
        <span></span>
        <button class="btn small close" type="button">Close lab</button></div>`);
    row.querySelector('.start').onclick = () => startLab(file);
    row.querySelector('.close').onclick = () => closeLab(file);
    const reset = row.querySelector('.reset');
    const initial = textbook ? lesson.solution : lesson.src;
    reset.textContent = textbook ? 'Undo changes' : 'Start over';
    reset.onclick = () => {
        if (textbook || window.confirm('Discard your code of this lab and start over?')) {
            entry.lab.setSrc(initial);
        }
    };
    row.querySelector('.copy').onclick = () => openWorkspace(entry.lab.src, lesson.srctype);
    el.append(header, intro, row, live);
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

// Back to the lab as it is before it is started; the reader's code stays.
function closeLab(file) {
    const entry = labs[file];
    entry.lab.destroy();
    entry.lab = null;
    entry.status = null;
    entry.el.querySelector('.lab-live').hidden = true;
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
        markRead(all('h2[data-step]').find(h => inSection(h, 'ordec-reveal').includes(el)));
        render();
        el.section.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    const section = element(`<section class="revealed" hidden><span class="tag"></span>
        <button class="btn small hide" type="button">Hide again</button></section>`);
    section.firstChild.textContent = el.getAttribute('tag') || 'Reveal';
    section.querySelector('.hide').onclick = () => {
        updateState(s => { delete s.guide.open[el.getAttribute('key')]; });
        render();
        gate.scrollIntoView({ block: 'nearest' });
    };
    section.append(...el.childNodes);
    el.append(gate, section);
    el.gate = gate;
    el.section = section;
}

// Fills the button of an option (of a prediction or a quiz) with its letter
// in a badge and its text (nodes) beside or below it.
function setOption(b, letter, nodes) {
    const key = element('<span class="key"></span>');
    key.textContent = letter;
    const text = element('<span></span>');
    text.append(...nodes);
    b.replaceChildren(key, text);
}

// A button that clears the reader's choices, shown by the render functions.
function clearButton(label, clear) {
    const row = element('<div class="clear"><button class="btn small" type="button"></button></div>');
    row.firstChild.textContent = label;
    row.firstChild.onclick = () => {
        updateState(clear);
        render();
    };
    return row;
}

function setupPredict(el) {
    const key = el.getAttribute('key');
    el.querySelectorAll('button[data-p]').forEach(b => {
        b.classList.add('pred');
        b.type = 'button';
        // "<b>A</b> · text"
        const letter = b.querySelector(':scope > b');
        if (letter) {
            const nodes = [...b.childNodes].filter(n => n !== letter);
            if (nodes[0]?.nodeType === Node.TEXT_NODE) {
                nodes[0].data = nodes[0].data.replace(/^\s*·\s*/, '');
            }
            setOption(b, letter.textContent, nodes);
        }
        b.onclick = () => {
            if (!predLocked(key)) {
                updateState(s => { s.guide.pred[key] = b.dataset.p; });
                render();
            }
        };
    });
    el.append(clearButton('Clear choice', s => { delete s.guide.pred[key]; }));
}

const revealOpen = el => Boolean(state.guide.open[el.getAttribute('key')]);

// A prediction is final once a reveal depending on it is open.
function predLocked(key) {
    return all(`ordec-reveal[pred="${CSS.escape(key)}"]`)
        .some(revealOpen);
}

function setupQuiz(el) {
    const key = el.getAttribute('key');
    el.querySelectorAll('.q').forEach((q, i) => {
        const opts = element('<div class="opts"></div>');
        q.querySelectorAll(':scope > ol > li').forEach((li, j) => {
            const b = element('<button type="button"></button>');
            setOption(b, String.fromCharCode(65 + j), [...li.childNodes]);
            b.onclick = () => {
                updateState(s => { (s.guide.quiz[key] ??= {})[i] = j; });
                render();
            };
            opts.appendChild(b);
        });
        q.querySelector(':scope > ol').replaceWith(opts);
    });
    el.append(clearButton('Clear answers', s => { delete s.guide.quiz[key]; }));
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
    // A worked example starts by itself when it comes into sight, and again
    // with this button once it has been closed.
    start.hidden = Boolean(lab);
    start.textContent = textbook ? 'Open the example' : src === undefined ? 'Start lab' : 'Continue lab';
    el.querySelector('.openrow .reset').hidden = !lab;
    el.querySelector('.openrow .copy').hidden = !lab;
    el.querySelector('.openrow .close').hidden = !lab;
    el.querySelector('.openrow span').textContent = !lab ? ''
        : textbook ? 'You can change the code; changes here are not kept.'
        : 'Your code is kept in this browser.';
}

function renderReveal(el) {
    const open = revealOpen(el);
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
    // Once the reveal is open, the prediction is cleared by hiding it.
    el.querySelector(':scope > .clear').hidden = !chosen || locked;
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
    el.querySelector(':scope > .clear').hidden = !Object.keys(answers).length;
}

function quizAnswered(el) {
    return Object.keys(state.guide.quiz[el.getAttribute('key')] ?? {}).length
        === el.querySelectorAll('.q').length;
}

// The steps of the page in the navigator, below its module, and their
// progress, which the headings show too.
function renderSteps() {
    const headings = all('h2[data-step]');
    const optional = h => h.hasAttribute('data-optional');
    if (!state.guide.read[page.file] && headings.every(h => optional(h) || sectionProgress(h)[0])) {
        updateState(s => { s.guide.read[page.file] = true; });
    }
    const steps = element('<ol class="steps" id="steps"></ol>');
    steps.append(...headings.map(h => {
        const [progress, text] = sectionProgress(h);
        h.classList.toggle('read', progress === 'read');
        h.classList.toggle('done', progress === 'done');
        const li = element('<li><a href="#"><span class="nm"></span></a></li>');
        li.querySelector('.nm').textContent = h.dataset.step;
        li.firstChild.title = `${h.dataset.step}: ${text}`;
        li.firstChild.onclick = (e) => {
            e.preventDefault();
            h.scrollIntoView({ block: 'start' });
        };
        progress && li.classList.add(progress);
        li.classList.toggle('opt', optional(h));
        li.classList.toggle('lab', Boolean(h.dataset.lesson));
        return li;
    }));
    const nav = $('modules');
    if (mapModule) {
        cmap.refresh(course.name);
        renderModuleList(nav, cmap, { sel: mapModule.id, steps });
        // The page's own module leads to the top of the page, not to its
        // first open lab.
        nav.querySelector('.row.sel').onclick = (e) => {
            e.preventDefault();
            body.scrollTop = 0;
        };
    } else {
        const title = element('<h2></h2>');
        title.textContent = page.title;
        nav.replaceChildren(title, steps);
    }
    markCurrentStep();
}

// Marks the step the reader is in: the last one whose heading is above the
// upper third of the page.
function markCurrentStep() {
    const line = body.getBoundingClientRect().top + body.clientHeight / 3;
    const headings = all('h2[data-step]');
    const cur = headings.findLast(h => h.getBoundingClientRect().top <= line) ?? headings[0];
    [...$('steps').children].forEach((li, i) => li.classList.toggle('cur', headings[i] === cur));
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

document.title = `${page.title} · ORDeC`;
$('mode').hidden = !hasTextbook;
$('mode').querySelectorAll('button').forEach(b => {
    b.onclick = () => b.dataset.value !== mode && switchMode(b.dataset.value);
});

updateState(() => {});
build(hasTextbook && localStorage.getItem(MODE_KEY) === 'textbook' ? 'textbook' : 'interactive');
if (params.has('lesson')) {
    labs[params.get('lesson')]?.el.scrollIntoView({ block: 'start' });
}
body.addEventListener('scroll', markCurrentStep, { passive: true });
// The page's module in sight in the navigator.
const selRow = $('modules').querySelector('.row.sel');
if (selRow) {
    $('modules').scrollTop = selRow.offsetTop - 60;
}

// For automated browser tests and debugging.
window.ordecGuide = { labs: () => labs, mode: () => mode };
