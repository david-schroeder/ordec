// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// A view shown directly in a page, without a result panel around it: a
// minimal counterpart of ResultViewer, driven by an OrdecClient through the
// same calls (registerClient, requestsView, beginRequest, updateProgress,
// updateView, updateViewListAndException).

import { viewClassOf } from './view/index.js';

// Lets the wheel scroll the page over el instead of zooming the view in it,
// until the user clicks into the view (Ctrl+wheel always zooms). Reports
// taller than el still scroll, as that is the browser's own doing.
export function scrollPageOver(el) {
    let active = false;
    el.addEventListener('pointerdown', () => { active = true; });
    el.addEventListener('pointerleave', () => { active = false; });
    el.addEventListener('wheel', (e) => {
        if (!active && !e.ctrlKey) {
            e.stopPropagation();
        }
    }, { capture: true, passive: true });
}

export class InlineView {
    // height: CSS height of the content, or null to fit the content.
    // onWanted: called when the view first comes into sight; it is not
    // requested before. Without onWanted, it is requested right away.
    constructor(el, viewName, { height = null, onWanted = null } = {}) {
        this.viewSelected = viewName;
        this.viewUpToDate = false;
        this.wanted = !onWanted;
        this.currentReq = null;
        this.view = null;
        el.classList.add('guide-view');
        this.status = document.createElement('div');
        this.status.className = 'guide-view-status';
        this.resContent = document.createElement('div');
        this.resContent.className = 'guide-view-content';
        if (height) {
            this.resContent.style.height = height;
        }
        el.replaceChildren(this.status, this.resContent);
        scrollPageOver(this.resContent);
        this.setStatus('Simulated when shown.');
        this.observer = new IntersectionObserver((entries) => {
            if (entries.some(e => e.isIntersecting)) {
                this.observer.disconnect();
                this.wanted = true;
                onWanted();
            }
        });
        if (onWanted) {
            this.observer.observe(el);
        }
    }

    setStatus(text) {
        this.status.textContent = text || '';
        this.status.hidden = !text;
    }

    registerClient(client) {
        this.client = client;
        if (client.exception) {
            this.updateViewListAndException();
        }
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
            this.setStatus(this.client.exception.text || this.client.exception.message);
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
        this.setStatus(null);
        const viewClass = viewClassOf[msg.type];
        if (!this.view) {
            this.view = new viewClass(this.resContent, this.viewSelected, this, null);
        }
        this.view.update(msg.data);
    }

    destroy() {
        this.observer.disconnect();
        this.view?.destroy?.();
    }
}
