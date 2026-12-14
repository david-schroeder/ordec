// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// The stored progress of a course, shared by course.js and guide.js (which
// write it) and courses.js (the course map, which reads it): localStorage
// 'ordecCourse:<name>' holds {version, currentLesson, lessons: {<stem>: {src,
// passed, ...}}, guide: {...}}; guide is described in guide.js.

export const STORAGE_VERSION = 1;

export function storageKey(courseName) {
    return 'ordecCourse:' + courseName;
}

export function lessonStem(file) {
    return file.replace(/\.[^.]+$/, '');
}

// The stored state of a course, or null if there is none (or none that this
// version can read).
export function readCourseState(courseName) {
    let state = null;
    try {
        state = JSON.parse(localStorage.getItem(storageKey(courseName)));
    } catch (e) {
        console.error('Failed to parse course state, starting fresh:', e);
    }
    return (state && state.version === STORAGE_VERSION) ? state : null;
}
