// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// The course map's modules and their progress, and the navigator: the module
// list in the left pane of the course map (courses.js) and of the module pages
// (guide.js). On the map, a row selects its module; on a module page, a row
// leads to its module, and the page's own module shows the page's steps.
//
// The map (src/ordec/courses/map.json, served with resolved lessons by
// /api/coursemap) tells two kinds of progress apart, as recorded by the courses
// themselves (course-state.js): labs completed, and module pages read. A
// module is complete once all its labs (or lessons) have passed. Nothing is
// locked: the map only recommends an order.

import { lessonStem, readCourseState } from './course-state.js';

// Module selected on the course map.
export const SEL_KEY = 'ordecCourseMap:sel';
// Whether the navigator is collapsed, on all course pages.
const COLLAPSED_KEY = 'ordecNavCollapsed';

export const esc = s => String(s).replace(/[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export const statusText = { planned: 'planned', done: 'complete', read: 'read',
    started: 'in progress', ready: 'ready', later: 'prerequisites open' };

export async function fetchCourseMap() {
    const res = await fetch('api/coursemap');
    if (!res.ok) {
        throw new Error(`Response status: ${res.status}`);
    }
    return new CourseMap(await res.json());
}

export class CourseMap {
    constructor(data) {
        Object.assign(this, data); // title, tracks, modules, courses
        this.byId = Object.fromEntries(this.modules.map(m => [m.id, m]));
        this.trackTitle = Object.fromEntries(this.tracks.map(t => [t.id, t.title]));
        // Map order (row by row): the order of the list and of Continue.
        this.ordered = this.modules.slice().sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]);
        this.leadsTo = {};
        this.modules.forEach(m => m.requires.forEach(r => (this.leadsTo[r] ??= []).push(m.id)));
        this.states = {};
    }

    // Reads the stored progress anew, of one course or of all.
    refresh(course = null) {
        if (course) {
            delete this.states[course];
        } else {
            this.states = {};
        }
    }

    courseState(course) {
        if (!(course in this.states)) {
            this.states[course] = readCourseState(course);
        }
        return this.states[course];
    }

    // The module whose page is file of course, if it is on the map.
    moduleOfPage(course, file) {
        return this.modules.find(m => m.page?.course === course && m.page.file === file) ?? null;
    }

    lessonPassed(l) {
        return Boolean(this.courseState(l.course)?.lessons?.[lessonStem(l.file)]?.passed);
    }

    // Whether the module page has been read (guide.js), and whether some of it has.
    pageRead(m) {
        return Boolean(m.page && this.courseState(m.page.course)?.guide?.read?.[m.page.file]);
    }

    partlyRead(m) {
        const sections = m.page && this.courseState(m.page.course)?.guide?.sections?.[m.page.file];
        return Object.keys(sections || {}).length > 0;
    }

    progress(m) {
        return { d: m.lessons.filter(l => this.lessonPassed(l)).length, n: m.lessons.length };
    }

    // 'planned' (no lessons yet), 'done' (all labs passed), 'read' (but not
    // done), 'started', 'ready' (all prerequisites done or read) or 'later'.
    // Planned prerequisites do not hold a module back.
    status(m) {
        if (!m.lessons.length) {
            return 'planned';
        }
        const p = this.progress(m);
        if (p.d === p.n) {
            return 'done';
        }
        if (this.pageRead(m)) {
            return 'read';
        }
        if (p.d > 0 || this.partlyRead(m)) {
            return 'started';
        }
        return m.requires.every(r => ['done', 'read', 'planned'].includes(this.status(this.byId[r])))
            ? 'ready' : 'later';
    }

    // "1 of 2 labs complete · read"
    progressText(m) {
        const p = this.progress(m), st = this.status(m);
        return `${p.d} of ${p.n} ${m.page ? 'labs' : 'lessons'} complete`
            + (this.pageRead(m) ? ' · read' : this.partlyRead(m) ? ' · partly read'
                : ['ready', 'later'].includes(st) ? ` · ${statusText[st]}` : '');
    }

    lessonUrl(l) {
        return (l.guide ? 'guide.html#' : 'app.html#')
            + new URLSearchParams({ course: l.course, lesson: l.file });
    }

    // Where to go on in module m: the first open lesson, or the module page if
    // no lesson is passed yet (its labs come after the question and the demo).
    moduleUrl(m) {
        if (m.page && !this.progress(m).d) {
            return 'guide.html#' + new URLSearchParams({ course: m.page.course, page: m.page.file });
        }
        return this.lessonUrl(m.lessons.find(l => !this.lessonPassed(l)) ?? m.lessons[0]);
    }

    // The module Continue leads to: a started module first, then a ready one,
    // required modules before optional ones. Modules that are complete or read
    // are left behind.
    nextStep() {
        for (const [st, optional] of [['started', false], ['ready', false], ['started', true], ['ready', true]]) {
            const m = this.ordered.find(m => this.status(m) === st && Boolean(m.optional) === optional);
            if (m) {
                return m;
            }
        }
        return null;
    }
}

// Renders the module list of map into el, grouped by track, with module sel
// marked. With onSelect, a row selects its module (course map); without, it
// leads to it, and a planned module to the course map with it selected. steps
// (an element) is shown below the row of sel.
export function renderModuleList(el, map, { sel = null, onSelect = null, steps = null } = {}) {
    let h = '';
    for (const t of map.tracks) {
        h += `<h2>${esc(t.title)}</h2>`;
        for (const m of map.ordered.filter(m => m.track === t.id)) {
            const st = map.status(m), p = map.progress(m);
            const cls = `row track-${m.track} st-${st}${m.optional ? ' opt' : ''}${m.id === sel ? ' sel' : ''}`;
            const inner = `<span class="id">${m.id}</span>
                <span class="nm">${esc(m.title)}${st === 'ready' ? '<i class="dot" title="Ready"></i>'
                    : st === 'read' ? '<i class="dot read" title="Read"></i>' : ''}</span>
                <span class="ct">${st === 'planned' ? 'planned' : `${p.d}/${p.n}`}</span>
                <span class="pb"><i style="width:${p.n ? (100 * p.d / p.n).toFixed(1) : 0}%"></i></span>`;
            const attrs = `class="${cls}" data-id="${m.id}" title="${
                esc(`${m.id} ${m.title}: ${st === 'planned' ? 'planned' : map.progressText(m)}`)}"`;
            if (onSelect) {
                h += `<button type="button" ${attrs}>${inner}</button>`;
            } else {
                const href = st === 'planned' ? 'courses.html' : map.moduleUrl(m);
                const current = m.id === sel ? ' aria-current="page"' : '';
                h += `<a ${attrs}${current} href="${esc(href)}">${inner}</a>`;
            }
        }
    }
    el.innerHTML = h;
    el.querySelectorAll('.row').forEach(r => r.addEventListener('click', () => {
        if (onSelect) {
            onSelect(r.dataset.id);
        } else if (map.status(map.byId[r.dataset.id]) === 'planned') {
            localStorage.setItem(SEL_KEY, r.dataset.id);
        }
    }));
    if (steps) {
        el.querySelector('.row.sel')?.after(steps);
    }
}

// The button that collapses the navigator to a rail of module badges and
// step numbers, and expands it again.
export function setupNavToggle() {
    const btn = document.getElementById('nav-toggle');
    const apply = (collapsed) => {
        document.body.classList.toggle('nav-collapsed', collapsed);
        btn.setAttribute('aria-expanded', String(!collapsed));
        btn.title = collapsed ? 'Expand the navigation' : 'Collapse the navigation';
    };
    apply(localStorage.getItem(COLLAPSED_KEY) === 'true');
    btn.onclick = () => {
        const collapsed = !document.body.classList.contains('nav-collapsed');
        localStorage.setItem(COLLAPSED_KEY, String(collapsed));
        apply(collapsed);
    };
}
