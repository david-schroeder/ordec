// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// The lab of a module page (guide.js): a source editor, the views of the
// student's cells behind tabs, and the results of the lab's checks. It needs
// no Golden Layout: the page decides what is shown, and the student only
// works on the circuit.
//
// Every lab has a connection of its own, as one connection holds one source.

import { OrdecClient } from './client.js';
import { ResultViewer } from './resultviewer.js';
import { ViewEventBus } from './app.js';
import { InlineView, scrollPageOver } from './inline-view.js';
import { createAceEditor, destroyAceEditor, setEditorMode, gotoSource,
    annotateException } from './ace-editor.js';

// Delay between the last edit and the rebuild, as in the workspace.
const REFRESH_TIMEOUT = 500;

// The report of the lab's lesson() view, bound to the source by the lesson's
// check_src (server.py, lesson_check_src). The last results stay in place
// while the checks run again or the code does not build.
class ChecksView extends InlineView {
    constructor(el, onStatus) {
        super(el, 'lesson()');
        this.onStatus = onStatus;
        this.setStatus(null);
    }

    beginRequest(req) {
        this.currentReq = req;
        this.onStatus('busy');
    }

    updateViewListAndException() {
        super.updateViewListAndException();
        const exc = this.client.exception;
        if (exc) {
            // Without a position in the source, the connection failed.
            const inSource = exc.pos || exc.frames?.length;
            this.setStatus((inSource ? 'The code does not run, so nothing is checked: ' : '')
                + exc.message);
            this.onStatus('error');
        } else {
            this.setStatus(null);
        }
        this.resContent.classList.toggle('lab-checks-stale', Boolean(exc));
    }

    updateView(msg) {
        super.updateView(msg);
        const checks = (msg.data?.elements ?? []).filter(e => e.element_type === 'passfail');
        this.onStatus(msg.exception || msg.cancelled ? 'error'
            : checks.length && checks.every(e => e.passed) ? 'pass' : 'fail');
    }
}

export class Lab {
    // lesson: entry of /api/course. src: the initial source. views: names of
    // the views offered as tabs; a trailing '?' marks a view the student has
    // yet to write, whose tab appears once it exists. onEdit(src) is called
    // after every edit, onStatus('busy' | 'pass' | 'fail' | 'error') when the
    // state of the checks changes.
    constructor(el, { lesson, src, views, onEdit, onStatus }) {
        this.onEdit = onEdit;
        this.views = views.map(v => ({ name: v.replace(/\?$/, ''), hidden: v.endsWith('?') }));

        el.innerHTML = `
            <div class="lab-panes">
                <div class="lab-editor"></div>
                <div class="lab-result">
                    <div class="lab-tabs" role="tablist"></div>
                    <div class="lab-view"></div>
                </div>
            </div>
            <div class="lab-checks"></div>`;
        this.el = el;
        this.tabs = el.querySelector('.lab-tabs');

        this.editor = createAceEditor(el.querySelector('.lab-editor'));
        setEditorMode(this.editor, lesson.srctype);
        this.setSrc(src);
        this.editor.session.on('change', () => this.edited());
        this.resizeObserver = new ResizeObserver(() => this.editor.resize());
        this.resizeObserver.observe(el.querySelector('.lab-editor'));

        this.bus = new ViewEventBus();
        this.bus.on('editor:goto-source', (data) => {
            if (data.file === '<webeditor>' && data.line) {
                gotoSource(this.editor, data);
            }
        });
        this.bus.on('editor:build-exception', exc => annotateException(this.editor, exc));
        // E.g. "Open schematic" of an instance, or the layout for a selected
        // DRC violation. With a single viewer, this closes the DRC or LVS
        // report, which drops its selection: put it back for the layout.
        this.bus.on('view:request-open', (data) => {
            const selected = ['drc:select', 'lvs:select']
                .map(event => [event, this.bus.getPending(event)]);
            this.showView(data.views[0]);
            selected.forEach(([event, sel]) => sel && this.bus.setPending(event, sel));
        });

        // A ResultViewer expects a Golden Layout container.
        const viewEl = el.querySelector('.lab-view');
        this.releaseViewer = () => {};
        this.viewer = new ResultViewer({
            element: viewEl,
            setTitle() {},
            setState() {},
            addEventListener: (name, callback) => { this.releaseViewer = callback; },
        }, { view: this.views[0].name, directView: true });
        scrollPageOver(viewEl);

        this.client = new OrdecClient(lesson.srctype, [], () => {}, null);
        this.client.app = { eventBus: this.bus };
        this.client.checkSrc = lesson.check_src;
        this.client.src = src;
        this.checks = new ChecksView(el.querySelector('.lab-checks'), onStatus);
        // Follows the view list, for the tabs (same calls as a viewer).
        const tabsFollower = {
            registerClient() {},
            requestsView: () => false,
            updateViewListAndException: () => this.updateTabs(),
        };
        this.client.registerResultViewers([this.viewer, this.checks, tabsFollower]);
        this.renderTabs();
        this.client.connect();
    }

    get src() {
        return this.editor.getValue();
    }

    setSrc(src) {
        this.editor.setValue(src);
        this.editor.clearSelection();
        this.editor.gotoLine(1);
    }

    edited() {
        this.onEdit(this.src);
        window.clearTimeout(this.timeout);
        this.timeout = window.setTimeout(() => {
            this.client.src = this.src;
            this.client.connect();
        }, REFRESH_TIMEOUT);
    }

    // Reveals the tabs of views the student has just written, and shows the
    // first of them.
    updateTabs() {
        // The view list spells out parameter defaults, the tab names do not:
        // MirrorTb(ratio=4).report_iv is MirrorTb().report_iv.
        const listed = [...this.client.views.keys()].map(n => n.replace(/\(.*\)/, '()'));
        const added = this.views.filter(v => v.hidden && listed.includes(v.name));
        if (added.length) {
            added.forEach(v => { v.hidden = false; });
            // Switching views moves the focus; the student may be typing.
            const typing = this.editor.isFocused();
            this.showView(added[0].name);
            if (typing) {
                this.editor.focus();
            }
        }
    }

    showView(name) {
        if (!this.views.some(v => v.name === name)) {
            this.views.push({ name, hidden: false });
        }
        if (this.viewer.viewSelected !== name) {
            this.viewer._onViewSelected(name);
        }
        this.renderTabs();
    }

    renderTabs() {
        this.tabs.replaceChildren(...this.views.filter(v => !v.hidden).map(v => {
            const b = document.createElement('button');
            b.type = 'button';
            b.role = 'tab';
            b.textContent = v.name;
            b.setAttribute('aria-selected', String(v.name === this.viewer.viewSelected));
            b.onclick = () => this.showView(v.name);
            return b;
        }));
    }

    destroy() {
        window.clearTimeout(this.timeout);
        this.resizeObserver.disconnect();
        this.client.registerResultViewers([]);
        this.client.sock.close();
        this.releaseViewer();
        this.checks.destroy();
        destroyAceEditor(this.editor);
        this.el.replaceChildren();
    }
}
