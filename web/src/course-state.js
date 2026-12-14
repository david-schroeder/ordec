// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// The stored progress of a course, shared by course.js (which writes it) and
// courses.js (the course map, which reads it): localStorage
// 'ordecCourse:<name>' holds {version, currentLesson, lessons: {<stem>: {...}}}.

export const STORAGE_VERSION = 1;

export function storageKey(courseName) {
    return 'ordecCourse:' + courseName;
}

export function lessonStem(file) {
    return file.replace(/\.[^.]+$/, '');
}
