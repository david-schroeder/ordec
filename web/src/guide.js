// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// Course guide: the module pages of a course (course.json "guide", served by
// server.py course_guide), shown as one scrolling notebook page. The
// workspace (editor, lesson report, views) is not shown beside it but inside
// the lab of the current lesson; elsewhere, figures and curves are static
// views. A page is an HTML fragment that uses a few custom elements to reach
// into the course:
//
//   <ordec-lab lesson="f.ord">       lab box with the lesson's state and a
//                                    "Start lab" button; holds the workspace
//                                    while its lesson is the current one
//   <ordec-lesson file="f.ord" cap>  "lesson N" (number from the manifest)
//   <ordec-reveal key=.. [lesson=..] [pred=..]>
//                                    section behind a gate; the slot="gate"
//                                    child is the gate text
//   <ordec-predict key=.. answer=..> prediction buttons (data-p, data-verdict)
//   <ordec-quiz key=..>              .q blocks with data-answer, ol, .ex
//   <ordec-demo fn=..>               in-page demo, a function of demos.js
//   <ordec-view view=.. height=..>   static view of the guide's connection,
//                                    e.g. a schematic or a report
//   <ordec-open view=.. lesson=..>   opens a view of the lesson in the
//                                    workspace
//
// Headings with data-step form the step list in the guide header;
// data-done names the reveal/quiz keys that mark the step done. Elements
// with data-module switch the module.
//
// The guide's views run on a connection of their own (guide.src imports the
// course's reference module), so that they neither depend on nor rebuild with
// the lesson source. Progress (opened reveals, predictions, quiz answers)
// lives in the course state, next to the lesson progress.

import './guide.css';
import { OrdecClient } from './client.js';
import { viewClassOf } from './view/index.js';
import { ViewEventBus } from './app.js';

// -- Canvas plotter for the demos ------------------------------------------

function ticks(a, b, n) {
    const s0 = (b - a) / n, m = Math.pow(10, Math.floor(Math.log10(s0))), r = s0 / m;
    const st = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * m, t = [];
    for (let v = Math.ceil(a / st - 1e-9) * st; v <= b + st * 1e-9; v += st) {
        t.push(+v.toFixed(10));
    }
    return t;
}

// Draws o (axes ranges x0/x1/y0/y1, labels xl/yl, tick formatters xf/yf,
// bands, hlines, vlines, series, markers) into the canvas cv; colors are
// CSS custom properties of the guide. Keeps o for redraws on resize and
// theme changes.
function plot(cv, o) {
    cv._o = o;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) {
        return;
    }
    const style = getComputedStyle(cv);
    const css = name => style.getPropertyValue(name).trim();
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const m = { l: 54, r: 14, t: 14, b: 40 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const X = x => m.l + (x - o.x0) / (o.x1 - o.x0) * pw;
    const Y = y => m.t + ph - (y - o.y0) / (o.y1 - o.y0) * ph;
    c.font = '12px ' + css('--sans');
    (o.bands || []).forEach(b => {
        c.fillStyle = css(b.color);
        c.fillRect(m.l, Y(b.y1), pw, Y(b.y0) - Y(b.y1));
    });
    c.strokeStyle = css('--line2');
    c.fillStyle = css('--ink2');
    c.lineWidth = 1;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    ticks(o.x0, o.x1, Math.max(3, Math.round(pw / 80))).forEach(v => {
        const x = X(v);
        c.beginPath(); c.moveTo(x, m.t); c.lineTo(x, m.t + ph); c.stroke();
        c.fillText(o.xf ? o.xf(v) : String(v), x, m.t + ph + 5);
    });
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    ticks(o.y0, o.y1, Math.max(3, Math.round(ph / 50))).forEach(v => {
        const y = Y(v);
        c.beginPath(); c.moveTo(m.l, y); c.lineTo(m.l + pw, y); c.stroke();
        c.fillText(o.yf ? o.yf(v) : String(v), m.l - 6, y);
    });
    c.strokeStyle = css('--ink3');
    c.lineWidth = 1.2;
    c.strokeRect(m.l, m.t, pw, ph);
    c.save();
    c.beginPath(); c.rect(m.l, m.t, pw, ph); c.clip();
    (o.hlines || []).concat(o.vlines || []).forEach(l => {
        c.strokeStyle = css(l.color || '--ink3');
        c.lineWidth = 1.2;
        c.setLineDash(l.dash || [5, 4]);
        c.beginPath();
        if ('y' in l) {
            c.moveTo(m.l, Y(l.y)); c.lineTo(m.l + pw, Y(l.y));
        } else {
            c.moveTo(X(l.x), m.t); c.lineTo(X(l.x), m.t + ph);
        }
        c.stroke();
        c.setLineDash([]);
    });
    (o.series || []).forEach(s => {
        c.strokeStyle = css(s.color);
        c.lineWidth = 2.2;
        c.beginPath();
        s.x.forEach((x, i) => {
            const px = X(x), py = Y(s.y[i]);
            i ? c.lineTo(px, py) : c.moveTo(px, py);
        });
        c.stroke();
    });
    (o.markers || []).forEach(k => {
        c.beginPath();
        c.arc(X(k.x), Y(k.y), 6, 0, 7);
        c.fillStyle = css(k.color || '--q');
        c.fill();
        c.lineWidth = 2;
        c.strokeStyle = css('--panel');
        c.stroke();
    });
    c.restore();
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    (o.series || []).filter(s => s.label).forEach((s, i) => {
        const y = m.t + 14 + i * 17;
        c.fillStyle = css('--panel');
        c.globalAlpha = .85;
        c.fillRect(m.l + pw - 170, y - 8, 166, 16);
        c.globalAlpha = 1;
        c.strokeStyle = css(s.color);
        c.lineWidth = 2.4;
        c.beginPath(); c.moveTo(m.l + pw - 164, y); c.lineTo(m.l + pw - 142, y); c.stroke();
        c.fillStyle = css('--ink2');
        c.fillText(s.label, m.l + pw - 136, y);
    });
    c.fillStyle = css('--ink2');
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    c.fillText(o.xl, m.l + pw / 2, H - 3);
    c.save();
    c.translate(12, m.t + ph / 2);
    c.rotate(-Math.PI / 2);
    c.textBaseline = 'top';
    c.fillText(o.yl, 0, -2);
    c.restore();
}

// -- Inline views ------------------------------------------------------------

// One <ordec-view>: a result viewer without panel, driven by the guide's
// client through the same calls as a ResultViewer (registerClient,
// requestsView, beginRequest, updateProgress, updateView,
// updateViewListAndException).
class InlineView {
    constructor(el, guide) {
        this.guide = guide;
        this.viewSelected = el.getAttribute('view');
        this.viewUpToDate = false;
        this.wanted = false; // set once the element first comes into sight
        this.currentReq = null;
        this.view = null;
        el.classList.add('guide-view');
        this.status = document.createElement('div');
        this.status.className = 'guide-view-status';
        this.resContent = document.createElement('div');
        this.resContent.className = 'guide-view-content';
        const height = el.getAttribute('height');
        if (height) {
            this.resContent.style.height = height + 'px';
        }
        el.replaceChildren(this.status, this.resContent);
        this.setStatus('Simulated when shown.');
        new IntersectionObserver((entries) => {
            if (!this.wanted && entries.some(e => e.isIntersecting)) {
                this.wanted = true;
                this.guide.requestViews();
            }
        }).observe(el);
    }

    setStatus(text) {
        this.status.textContent = text || '';
        this.status.hidden = !text;
    }

    registerClient(client) {
        this.client = client;
    }

    requestsView() {
        return this.wanted && !this.viewUpToDate;
    }

    beginRequest(req) {
        this.currentReq = req;
        this.setStatus('Simulating…');
    }

    updateProgress() {
    }

    flashRefreshBar() {
    }

    updateViewListAndException() {
        if (this.client.exception) {
            this.setStatus('The guide connection failed: '
                + (this.client.exception.message || ''));
        } else {
            // A new connection: its results replace the shown ones.
            this.viewUpToDate = false;
        }
    }

    updateView(msg) {
        this.viewUpToDate = true;
        if (msg.cancelled || msg.exception) {
            this.setStatus(msg.cancelled ? 'Cancelled.'
                : (msg.exception.text || msg.exception.message));
            return;
        }
        const viewClass = viewClassOf[msg.type];
        if (!this.view) {
            this.view = new viewClass(this.resContent, this.viewSelected, this, null);
        }
        this.view.update(msg.data);
        this.setStatus(null);
    }
}

// -- The guide ---------------------------------------------------------------

export class Guide {
    constructor(controller, app) {
        this.controller = controller;
        this.app = app;
        this.course = controller.course;
        this.data = controller.course.guide;
        const state = controller.state;
        state.guide = state.guide || {};
        this.st = state.guide;
        this.st.open = this.st.open || {};
        this.st.pred = this.st.pred || {};
        this.st.quiz = this.st.quiz || {};
        this.demos = null; // the demos.js module, once loaded
        this.demosStarted = new Set(); // module indices whose demos run
        this.views = [];
        this.client = null;
        this.shownLesson = null; // lesson the guide last followed
    }

    save() {
        this.controller.saveState();
    }

    lessonIndex(file) {
        const i = this.course.lessons.findIndex(l => l.file === file);
        if (i < 0) {
            console.error('guide: unknown lesson', file);
        }
        return i;
    }

    // Replaces the workspace by the notebook page. The workspace moves into
    // the lab of the current lesson (placeWorkspace), or waits hidden in
    // this.park while the shown module has no such lab.
    async mount(workspace) {
        const pane = document.createElement('div');
        pane.className = 'guide';
        pane.id = 'coursemain';
        workspace.parentElement.insertBefore(pane, workspace);
        this.workspace = workspace;
        this.park = document.createElement('div');
        this.park.hidden = true;
        this.park.appendChild(workspace);
        document.body.appendChild(this.park);

        if (this.data.css) {
            const style = document.createElement('style');
            style.textContent = this.data.css;
            document.head.appendChild(style);
        }
        if (this.data.js) {
            // demos.js is part of the course package, as trusted as the
            // frontend itself.
            const url = URL.createObjectURL(
                new Blob([this.data.js], { type: 'text/javascript' }));
            try {
                this.demos = await import(/* @vite-ignore */ url);
            } finally {
                URL.revokeObjectURL(url);
            }
        }

        pane.innerHTML = `
            <div class="guide-head">
                <select class="guide-modsel" aria-label="Module"></select>
                <ol class="guide-steps"></ol>
            </div>
            <div class="guide-body"></div>`;
        this.pane = pane;
        this.body = pane.querySelector('.guide-body');
        this.modsel = pane.querySelector('.guide-modsel');
        this.modsel.onchange = () => this.showModule(parseInt(this.modsel.value, 10));
        this.articles = this.data.modules.map((m, i) => {
            const option = document.createElement('option');
            option.value = i;
            option.textContent = `${i} · ${m.title}` + (m.html ? '' : ' (planned)');
            option.disabled = !m.html;
            this.modsel.appendChild(option);
            if (!m.html) {
                return null;
            }
            const article = document.createElement('article');
            article.className = 'guide-module';
            article.hidden = true;
            article.innerHTML = m.html;
            this.body.appendChild(article);
            this.setupArticle(article);
            return article;
        });
        this.body.addEventListener('click', (ev) => {
            const link = ev.target.closest('[data-module]');
            if (link) {
                ev.preventDefault();
                this.showModule(parseInt(link.dataset.module, 10), true);
            }
        });
        // Redraw the demo plots when their size or the theme changes.
        const redraw = () => this.body.querySelectorAll('canvas').forEach(
            cv => cv._o && plot(cv, cv._o));
        new ResizeObserver(redraw).observe(this.body);
        new MutationObserver(redraw).observe(document.body,
            { attributes: true, attributeFilter: ['class'] });

        const current = this.moduleOfLesson(this.controller.currentLesson);
        this.showModule(this.st.module ?? current ?? 0);
        this.shownLesson = this.controller.currentLesson;
        this.render();
    }

    moduleOfLesson(i) {
        const file = this.course.lessons[i]?.file;
        const k = this.articles.findIndex(a =>
            a && a.querySelector(`ordec-lab[lesson="${CSS.escape(file)}"]`));
        return k >= 0 ? k : null;
    }

    showModule(k, scroll = false) {
        if (!this.articles[k]) {
            return;
        }
        this.articles.forEach((a, i) => a && (a.hidden = (i !== k)));
        this.st.module = k;
        this.save();
        this.modsel.value = k;
        if (scroll) {
            this.body.scrollTop = 0;
        }
        if (this.demos && !this.demosStarted.has(k)) {
            this.demosStarted.add(k);
            this.articles[k].querySelectorAll('ordec-demo').forEach(el => {
                const fn = this.demos[el.getAttribute('fn')];
                if (fn) {
                    fn(el, { plot });
                } else {
                    console.error('guide: unknown demo', el.getAttribute('fn'));
                }
            });
        }
        this.renderSteps();
        if (this.workspace) {
            this.placeWorkspace();
        }
    }

    // -- Element setup (once per page) --------------------------------------

    setupArticle(article) {
        article.querySelectorAll('ordec-lesson').forEach(el => {
            const i = this.lessonIndex(el.getAttribute('file'));
            el.textContent = (el.hasAttribute('cap') ? 'Lesson ' : 'lesson ') + (i + 1);
        });
        article.querySelectorAll('ordec-lab').forEach(el => this.setupLab(el));
        article.querySelectorAll('ordec-reveal').forEach(el => this.setupReveal(el));
        article.querySelectorAll('ordec-predict').forEach(el => this.setupPredict(el));
        article.querySelectorAll('ordec-quiz').forEach(el => this.setupQuiz(el));
        article.querySelectorAll('ordec-open').forEach(el => this.setupOpen(el));
        article.querySelectorAll('ordec-view').forEach(el => {
            this.views.push(new InlineView(el, this));
        });
        article.querySelectorAll('h2[data-step]').forEach(h => {
            if (!h.id) {
                h.id = 'guide-step-' + Math.random().toString(36).slice(2);
            }
        });
    }

    setupLab(el) {
        const i = this.lessonIndex(el.getAttribute('lesson'));
        const lesson = this.course.lessons[i];
        const body = document.createElement('div');
        body.className = 'lab-body';
        body.append(...el.childNodes);
        const header = document.createElement('header');
        header.innerHTML = `<span></span><small></small>`;
        header.firstChild.textContent =
            `ORDeC lab · lesson ${i + 1} "${lesson?.title ?? '?'}"`;
        const row = document.createElement('div');
        row.className = 'openrow';
        row.innerHTML = `<button class="btn pri" type="button">Start lab</button><span></span>`;
        row.querySelector('button').onclick = () => this.controller.activateLesson(i);
        body.appendChild(row);
        const slot = document.createElement('div');
        slot.className = 'lab-workspace';
        slot.hidden = true;
        el.append(header, body, slot);
        el.labIndex = i;
    }

    setupReveal(el) {
        const gate = document.createElement('div');
        gate.className = 'gate';
        const text = el.querySelector(':scope > [slot="gate"]');
        if (text) {
            text.removeAttribute('slot');
            gate.appendChild(text);
        }
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = `<button class="btn" type="button"></button><span class="gate-note"></span>`;
        row.querySelector('button').onclick = () => this.openReveal(el);
        gate.appendChild(row);
        const section = document.createElement('section');
        section.className = 'revealed';
        section.hidden = true;
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = el.getAttribute('tag') || 'Reveal';
        section.append(tag, ...el.childNodes);
        el.append(gate, section);
        el.gate = gate;
        el.section = section;
    }

    openReveal(el) {
        this.st.open[el.getAttribute('key')] = true;
        this.save();
        this.render();
        el.section.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }

    setupPredict(el) {
        const key = el.getAttribute('key');
        el.querySelectorAll('button[data-p]').forEach(b => {
            b.classList.add('pred');
            b.type = 'button';
            b.onclick = () => {
                if (this.predLocked(key)) {
                    return;
                }
                this.st.pred[key] = b.dataset.p;
                this.save();
                this.render();
            };
        });
    }

    // A prediction is final once a reveal depending on it is open.
    predLocked(key) {
        return [...this.body.querySelectorAll(`ordec-reveal[pred="${CSS.escape(key)}"]`)]
            .some(r => this.st.open[r.getAttribute('key')]);
    }

    setupQuiz(el) {
        const key = el.getAttribute('key');
        el.querySelectorAll('.q').forEach((q, i) => {
            const answer = parseInt(q.dataset.answer, 10);
            const opts = document.createElement('div');
            opts.className = 'opts';
            q.querySelectorAll(':scope > ol > li').forEach((li, j) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.dataset.j = j;
                b.append(...li.childNodes);
                b.onclick = () => {
                    this.st.quiz[key] = this.st.quiz[key] || {};
                    this.st.quiz[key][i] = j;
                    this.save();
                    this.render();
                };
                opts.appendChild(b);
            });
            q.querySelector(':scope > ol').replaceWith(opts);
            q.answer = answer;
        });
    }

    setupOpen(el) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn small';
        b.append(...el.childNodes);
        if (!b.textContent.trim()) {
            b.textContent = el.getAttribute('view');
        }
        b.onclick = () => this.app.eventBus.emit('view:request-open',
            { views: [el.getAttribute('view')] });
        el.appendChild(b);
    }

    // -- State rendering ----------------------------------------------------

    // Brings every element up to date with the course state. Called by the
    // CourseController whenever lesson state or report status change.
    render() {
        if (!this.body) {
            return;
        }
        const c = this.controller;
        // Follow lesson switches made elsewhere (navigator, lab buttons):
        // show the module holding the new lesson's lab.
        if (c.currentLesson !== this.shownLesson) {
            this.shownLesson = c.currentLesson;
            const k = this.moduleOfLesson(c.currentLesson);
            if (k !== null && k !== this.st.module) {
                this.showModule(k, true);
            }
        }
        this.body.querySelectorAll('ordec-lab').forEach(el => this.renderLab(el));
        this.placeWorkspace();
        this.body.querySelectorAll('ordec-reveal').forEach(el => this.renderReveal(el));
        this.body.querySelectorAll('ordec-predict').forEach(el => this.renderPredict(el));
        this.body.querySelectorAll('ordec-quiz').forEach(el => this.renderQuiz(el));
        this.body.querySelectorAll('ordec-open').forEach(el => {
            const i = el.hasAttribute('lesson')
                ? this.lessonIndex(el.getAttribute('lesson')) : c.currentLesson;
            const b = el.querySelector('button');
            b.disabled = (i !== c.currentLesson);
            b.title = b.disabled ? `Start lesson ${i + 1} to open this view.` : '';
        });
        this.renderSteps();
    }

    // Moves the workspace into the lab of the current lesson, if the shown
    // module has it. Golden Layout follows the size of its new container.
    placeWorkspace() {
        const article = this.articles[this.st.module];
        const lab = article && [...article.querySelectorAll('ordec-lab')]
            .find(el => el.labIndex === this.controller.currentLesson);
        const target = lab ? lab.querySelector('.lab-workspace') : this.park;
        this.body.querySelectorAll('.lab-workspace').forEach(s => s.hidden = (s !== target));
        if (this.workspace.parentElement !== target) {
            target.appendChild(this.workspace);
        }
    }

    renderLab(el) {
        const c = this.controller, i = el.labIndex;
        const current = (i === c.currentLesson), passed = c.lessonPassed(i);
        const status = current
            ? { busy: 'checking…', unchecked: 'not checked', pass: 'solved',
                fail: 'unsolved', error: 'check error' }[c.reportStatus]
            : passed ? 'solved' : c.lessonUnlocked(i) ? 'not started' : 'locked';
        el.querySelector(':scope > header small').textContent = status;
        el.classList.toggle('lab-current', current);
        el.classList.toggle('lab-passed', passed);
        const button = el.querySelector('.openrow button');
        const note = el.querySelector('.openrow span');
        button.hidden = current;
        button.disabled = !c.lessonUnlocked(i);
        button.textContent = passed ? 'Open lab again' : 'Start lab';
        note.textContent = current
            ? ''
            : c.lessonUnlocked(i) ? ''
            : `Unlocks once lesson ${i} passes.`;
    }

    renderReveal(el) {
        const key = el.getAttribute('key');
        const open = Boolean(this.st.open[key]);
        el.gate.hidden = open;
        el.section.hidden = !open;
        const pred = el.getAttribute('pred');
        if (open) {
            const verdict = el.section.querySelector('.verdict');
            const predEl = pred && this.body.querySelector(
                `ordec-predict[key="${CSS.escape(pred)}"]`);
            if (verdict && predEl) {
                const b = predEl.querySelector(
                    `button[data-p="${CSS.escape(this.st.pred[pred] || '')}"]`);
                verdict.innerHTML = b ? b.dataset.verdict : '';
            }
            return;
        }
        const button = el.gate.querySelector('button');
        const note = el.gate.querySelector('.gate-note');
        const lesson = el.getAttribute('lesson');
        const i = lesson ? this.lessonIndex(lesson) : null;
        const label = el.getAttribute('open-label') || 'Show the reveal';
        if (pred && !this.st.pred[pred]) {
            button.textContent = label;
            button.className = 'btn pri';
            button.disabled = true;
            note.textContent = el.getAttribute('pred-hint') || 'Pick an answer above first.';
        } else if (i === null || this.controller.lessonPassed(i)) {
            button.textContent = label;
            button.className = 'btn pri';
            button.disabled = false;
            note.textContent = i === null ? '' : `Lesson ${i + 1} passes.`;
        } else {
            button.textContent = 'Show it anyway';
            button.className = 'btn';
            button.disabled = false;
            note.textContent = `Lesson ${i + 1} is not solved yet.`;
        }
    }

    renderPredict(el) {
        const key = el.getAttribute('key'), answer = el.getAttribute('answer');
        const chosen = this.st.pred[key], locked = this.predLocked(key);
        el.querySelectorAll('button[data-p]').forEach(b => {
            b.setAttribute('aria-pressed', String(b.dataset.p === chosen));
            b.classList.toggle('right', locked && b.dataset.p === answer);
            b.classList.toggle('wrong', locked && b.dataset.p !== answer
                && b.dataset.p === chosen);
        });
    }

    renderQuiz(el) {
        const answers = this.st.quiz[el.getAttribute('key')] || {};
        el.querySelectorAll('.q').forEach((q, i) => {
            const j = answers[i];
            q.querySelectorAll('.opts button').forEach(b => {
                const k = parseInt(b.dataset.j, 10);
                b.classList.toggle('ok', j !== undefined && k === q.answer);
                b.classList.toggle('no', j !== undefined && k === j && j !== q.answer);
            });
            const ex = q.querySelector('.ex');
            if (ex) {
                ex.hidden = (j === undefined);
            }
        });
    }

    keyDone(key) {
        if (this.st.open[key]) {
            return true;
        }
        const quiz = this.body.querySelector(`ordec-quiz[key="${CSS.escape(key)}"]`);
        return Boolean(quiz) && Object.keys(this.st.quiz[key] || {}).length
            === quiz.querySelectorAll('.q').length;
    }

    renderSteps() {
        const article = this.articles[this.st.module];
        const steps = this.pane.querySelector('.guide-steps');
        steps.replaceChildren();
        if (!article) {
            return;
        }
        article.querySelectorAll('h2[data-step]').forEach(h => {
            const li = document.createElement('li');
            const a = document.createElement('a');
            a.href = '#';
            a.textContent = h.dataset.step;
            a.onclick = (ev) => {
                ev.preventDefault();
                h.scrollIntoView({ block: 'start' });
            };
            li.appendChild(a);
            const done = (h.dataset.done || '').split(/\s+/).filter(Boolean);
            li.classList.toggle('done', done.length > 0 && done.every(k => this.keyDone(k)));
            li.classList.toggle('opt', h.hasAttribute('data-optional'));
            steps.appendChild(li);
        });
    }

    // -- Guide connection -----------------------------------------------------

    // Dispatches the views that came into sight; connects on first need.
    requestViews() {
        if (!this.client) {
            this.client = new OrdecClient('python', this.views, () => {}, null);
            // A bus of its own: the static views must not reach the
            // workspace (e.g. "Open schematic" of an instance).
            this.client.app = { eventBus: new ViewEventBus() };
            this.client.src = this.data.src;
            this.client.connect();
        } else {
            this.client.requestViews();
        }
    }
}
