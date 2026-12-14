// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// The Ace source editor as the workspace (main.js) and the labs of the course
// guide (guide-lab.js) use it: creation, theme, and the two ways in which
// results point into the source (build errors and click-to-source).

import './ace-ord-style.css'

import 'ace-builds/src-noconflict/ace'
import "ace-builds/src-noconflict/mode-python";
import "ace-builds/src-noconflict/theme-github";
import "ace-builds/src-noconflict/theme-github_dark";
import "ace-builds/src-noconflict/ext-language_tools";
import "ace-builds/src-noconflict/ext-searchbox";

import { OrdMode } from "./ace-ord-mode.js";
import { excSummary } from "./resultviewer.js";
import { registerAceEditor, unregisterAceEditor } from './theme.js';

export function createAceEditor(element) {
    const editor = ace.edit(element);
    registerAceEditor(editor);
    // Font size comes from the shared --font-size-code token, which also
    // sizes the preformatted/code text in reports. The font family needs
    // the token's monospace fallback: if the Inconsolata web font is not
    // available, Ace would otherwise measure the browser's proportional
    // default font, and the cursor drifts away from the typed text.
    const rootStyle = getComputedStyle(document.documentElement);
    editor.setOptions({
        fontFamily: rootStyle.getPropertyValue('--font-mono').trim(),
        fontSize: rootStyle.getPropertyValue('--font-size-code').trim() || "11.5pt"
    });
    return editor;
}

export function destroyAceEditor(editor) {
    unregisterAceEditor(editor);
    editor.destroy();
}

export function setEditorMode(editor, srctype) {
    editor.session.setMode(srctype == "ord" ? new OrdMode() : "ace/mode/python");
}

// Click-to-source: moves the cursor to data.line, data.column (1-based).
export function gotoSource(editor, data) {
    // ORD columns are 1-based; Ace's gotoLine expects a 0-based column.
    const aceColumn = data.column ? data.column - 1 : 0;
    editor.gotoLine(data.line, aceColumn, true);
    editor.focus();
}

// The exception's location within the integrated editor's source, to point
// an annotation at: the syntax error position if it lies there, otherwise
// the deepest traceback frame that does. Returns {lineno, col} (1-based,
// col may be null) or null if the exception has no location in the editor.
// ('<webeditor>' is the filename the server stamps on such frames/positions.)
function excEditorLocation(exc) {
    if (!exc) {
        return null;
    }
    if (exc.pos && exc.pos.filename === '<webeditor>') {
        return { lineno: exc.pos.lineno, col: exc.pos.col };
    }
    const frame = (exc.frames || []).findLast(
        f => f.filename === '<webeditor>');
    return frame ? { lineno: frame.lineno, col: null } : null;
}

// Build errors mark the failing line in the editor with a red gutter
// annotation: the syntax error position if there is one, otherwise the
// deepest traceback frame in the editor source. Cleared again by exc=null,
// on the next successful build (client.js). Operational errors (auth,
// protocol) carry no position and just clear the annotation.
export function annotateException(editor, exc) {
    const loc = excEditorLocation(exc);
    editor.session.setAnnotations(loc ? [{
        row: loc.lineno - 1,
        column: (loc.col || 1) - 1,
        type: 'error',
        text: excSummary(exc),
    }] : []);
}
