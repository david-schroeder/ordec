// SPDX-FileCopyrightText: 2026 ORDeC contributors
// SPDX-License-Identifier: Apache-2.0

// Canvas plotter for the in-page demos of the course guide (demos.js).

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
export function plot(cv, o) {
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
