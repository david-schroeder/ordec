// In-page demos of the Analog Circuit Explorer guide (guide/*.html). Each
// export is called once with its <ordec-demo> element and {plot}, the
// guide's canvas plotter (see web/src/guide.js).

// Approximate NMOS (W/L = 1 µm / 1 µm), calibrated loosely to SG13G2:
// square law with a smooth weak-inversion transition and channel-length
// modulation. Good for intuition about the size of the effects, not for
// design numbers.
function idModel(vgs, vds, T) {
    const ut = 8.617e-5 * T, n = 1.35, vth = 0.34 - 0.0009 * (T - 300);
    const k = 600e-6 * Math.pow(T / 300, -1.5), lam = 0.2;
    const a = 2 * n * ut, z = (vgs - vth) / a;
    const veff = z > 30 ? vgs - vth : a * Math.log1p(Math.exp(z));
    const vde = Math.min(Math.max(vds, 0), veff), core = k * (veff * vde - vde * vde / 2);
    const w = veff / (veff + 4 * n * ut), f = w + (1 - w) * (1 - Math.exp(-Math.max(vds, 0) / ut));
    return core * (1 + lam * Math.max(vds, 0)) * f;
}
const VDD = 1.2, IREF = 10e-6, T0 = 300.15;

// Bisection for the x in [lo, hi] where f(x) crosses zero, f(lo) < 0.
function solve(f, lo, hi, n = 50) {
    for (let i = 0; i < n; i++) {
        const m = (lo + hi) / 2;
        if (f(m) < 0) lo = m; else hi = m;
    }
    return (lo + hi) / 2;
}

// Gate voltage of a diode-connected device carrying IREF.
const vgDiode = T => solve(v => idModel(v, v, T) - IREF, 0, VDD, 60);

const fmtI = i => i >= 1e-6 ? (i * 1e6).toPrecision(3) + ' µA'
    : i >= 1e-9 ? (i * 1e9).toPrecision(3) + ' nA' : (i * 1e12).toPrecision(3) + ' pA';

// Wires buttons with data-nudge="<step>" to step the range input inp.
function nudges(root, inp, upd) {
    root.querySelectorAll('[data-nudge]').forEach(b => b.addEventListener('click', () => {
        inp.value = (+inp.value + +b.dataset.nudge).toFixed(4);
        upd();
    }));
}

// Module 0: drain current against gate voltage, linear or logarithmic.
export function transistor(root, { plot }) {
    const $ = s => root.querySelector(s);
    const vIn = $('.vgs'), cv = $('canvas');
    const id = v => idModel(v, 0.6, T0);
    const xs = [];
    for (let v = 0; v <= 1.2001; v += 0.01) xs.push(+v.toFixed(2));
    const ys = xs.map(id);
    const decLabel = v => ({ '-11': '10p', '-10': '100p', '-9': '1n', '-8': '10n', '-7': '100n',
        '-6': '1µ', '-5': '10µ', '-4': '100µ' })[String(Math.round(v))] || '';
    const upd = () => {
        const v = +vIn.value, i = id(v), log = $('input[value="log"]').checked;
        const pct = (id(v + 0.001) / i - 1) * 100;
        const dec = (solve(x => id(x) - 10 * i, v, v + 1.5) - v) * 1000;
        const ty = log ? (x => Math.log10(Math.max(x, 1e-15))) : (x => x * 1e6);
        $('output').textContent = (v * 1000).toFixed(0) + ' mV';
        plot(cv, log
            ? { x0: 0, x1: 1.2, y0: -11, y1: -3.5, xl: 'gate voltage VGS (V)', yl: 'drain current (A)',
                xf: x => x.toFixed(1), yf: decLabel, series: [{ x: xs, y: ys.map(ty), color: '--n' }],
                hlines: [{ y: ty(IREF), dash: [2, 3] }], markers: [{ x: v, y: ty(i) }] }
            : { x0: 0, x1: 1.2, y0: 0, y1: 130, xl: 'gate voltage VGS (V)', yl: 'drain current (µA)',
                xf: x => x.toFixed(1), yf: x => x.toFixed(0), series: [{ x: xs, y: ys.map(ty), color: '--n' }],
                hlines: [{ y: ty(IREF), dash: [2, 3] }], markers: [{ x: v, y: ty(i) }] });
        $('.r-id').textContent = fmtI(i);
        $('.r-mv').textContent = '+' + pct.toFixed(pct < 1 ? 2 : 1) + ' %';
        $('.r-dec').textContent = v + dec / 1000 > 1.2 ? 'beyond 1.2 V' : '+' + dec.toFixed(0) + ' mV';
        let t;
        if (v < 0.3) {
            t = log ? `Weak inversion: the current is tiny but not zero, and each ${dec.toFixed(0)} mV multiplies it by ten. On the log axis, that is a straight line.`
                : 'On the linear axis this looks like zero. Switch to the logarithmic axis.';
        } else if (i < IREF * 0.97) {
            t = `${fmtI(i)}: not yet 10 µA (the dashed line). Each millivolt adds ${pct.toFixed(1)} %.`;
        } else if (i <= IREF * 1.03) {
            t = 'Within 3 % of 10 µA. Use the ±1 mV buttons: how many steps until you leave the window?';
        } else {
            t = `Strong inversion: ${fmtI(i)}, and each millivolt adds only ${pct.toFixed(2)} %. For ten times the current you would need ${v + dec / 1000 > 1.2 ? 'more than the 1.2 V supply' : dec.toFixed(0) + ' mV more'}.`;
        }
        $('.say').textContent = t;
    };
    vIn.addEventListener('input', upd);
    root.querySelectorAll('input[type="radio"]').forEach(r => r.addEventListener('change', upd));
    nudges(root, vIn, upd);
    upd();
}

// Module 1: a transistor sinking a 10 µA reference at a hand-set gate
// voltage; the drain voltage shows whether the gate is right.
export function gateByHand(root, { plot }) {
    const $ = s => root.querySelector(s);
    const vgsIn = $('.vgs'), tIn = $('.temp'), cv = $('canvas');
    // Drain voltage at which the transistor sinks exactly IREF; pinned to
    // VDD when it cannot sink IREF even with the full supply across it.
    const drainV = (vgs, T) => idModel(vgs, VDD, T) < IREF ? VDD
        : solve(x => idModel(vgs, x, T) - IREF, 0, VDD);
    const upd = () => {
        const vgs = +vgsIn.value, tc = +tIn.value, T = tc + 273.15;
        $('.o-vgs').textContent = (vgs * 1000).toFixed(0) + ' mV';
        $('.o-temp').textContent = tc + ' °C';
        const xs = [], ys = [];
        for (let v = 0.35; v <= 0.6501; v += 0.0015) {
            xs.push(v);
            ys.push(drainV(v, T));
        }
        const inBand = xs.filter((v, i) => ys[i] > 0.2 && ys[i] < 1.0);
        const win = inBand.length ? (inBand[inBand.length - 1] - inBand[0]) * 1000 : 0;
        const vd = drainV(vgs, T);
        plot(cv, { x0: 0.35, x1: 0.65, y0: 0, y1: 1.25, xl: 'gate voltage VGS (V)', yl: 'drain voltage (V)',
            xf: v => v.toFixed(2), yf: v => v.toFixed(1), bands: [{ y0: 0.2, y1: 1.0, color: '--sat-soft' }],
            series: [{ x: xs, y: ys, color: '--n' }], markers: [{ x: vgs, y: vd }] });
        $('.r-vd').textContent = vd.toFixed(3) + ' V';
        $('.r-id').textContent = (idModel(vgs, 0.6, T) * 1e6).toFixed(2) + ' µA at 0.6 V';
        $('.r-win').textContent = win.toFixed(0) + ' mV';
        let t;
        if (vd >= VDD - 1e-6) {
            t = 'The transistor cannot sink 10 µA at this gate voltage, so the drain is pulled all the way up to the supply. Raise V<sub>GS</sub>.';
        } else if (vd < 0.2) {
            t = 'The transistor wants more than 10 µA, so the drain collapses towards ground and the transistor leaves saturation. Lower V<sub>GS</sub>.';
        } else {
            t = `In the band: the transistor sinks exactly 10 µA with ${vd.toFixed(2)} V at its drain. Now change the temperature by 20 °C and watch the marker.`;
        }
        $('.say').innerHTML = t;
    };
    vgsIn.addEventListener('input', upd);
    tIn.addEventListener('input', upd);
    nudges(root, vgsIn, upd);
    upd();
}

// Module 2: a mirror output transistor with and without a stacked
// transistor (gate VC) on top.
export function stacked(root, { plot }) {
    const $ = s => root.querySelector(s);
    const stIn = $('.stack'), vcIn = $('.vc'), cv = $('canvas');
    const T = T0, vg0 = vgDiode(T);
    // Saturation voltage of the lower transistor (the model's effective
    // overdrive).
    const a2 = 2 * 1.35 * 8.617e-5 * T;
    const vsat = a2 * Math.log1p(Math.exp((vg0 - (0.34 - 0.0009 * (T - 300))) / a2));
    // Lower transistor at vg0 with the stacked transistor on top: the
    // middle node x carries equal currents; returns [current, x].
    const stack = (vc, vout) => {
        const x = solve(m => idModel(vg0, m, T) - idModel(vc - m, vout - m, T), 0, vout);
        return [idModel(vg0, x, T), x];
    };
    const vs = [];
    for (let v = 0; v <= 1.2001; v += 0.01) vs.push(+v.toFixed(2));
    const holdFrom = f => {
        const top = f(1.2);
        let k = vs.length - 1;
        while (k > 0 && f(vs[k - 1]) >= 0.98 * top) k--;
        return vs[k];
    };
    const upd = () => {
        const on = stIn.checked, vc = +vcIn.value;
        vcIn.disabled = !on;
        $('.o-stack').textContent = on ? 'on' : 'off';
        $('.o-vc').textContent = vc.toFixed(2) + ' V';
        const fs = v => idModel(vg0, v, T), fc = v => stack(vc, v)[0], f = on ? fc : fs;
        const series = [{ x: vs, y: vs.map(v => fs(v) * 1e6), color: on ? '--cut' : '--n', label: 'single transistor' }];
        if (on) {
            series.push({ x: vs, y: vs.map(v => fc(v) * 1e6), color: '--sat', label: 'with stacked transistor' });
        }
        const hold = holdFrom(f), flat = f(1.2) / f(0.6);
        plot(cv, { x0: 0, x1: 1.2, y0: 0, y1: 14, xl: 'output voltage (V)', yl: 'output current (µA)',
            xf: v => v.toFixed(1), hlines: [{ y: 10, dash: [2, 3] }],
            vlines: [{ x: hold, color: on ? '--sat' : '--n', dash: [2, 4] }], series });
        $('.r-flat').textContent = flat.toFixed(3);
        $('.r-hold').textContent = hold.toFixed(2) + ' V';
        $('.r-x').textContent = on ? `${stack(vc, 0.6)[1].toFixed(3)} V → ${stack(vc, 1.2)[1].toFixed(3)} V`
            : '0.600 V → 1.200 V';
        let t;
        if (!on) {
            t = 'A single transistor: its drain is the output, and the current climbs by about 10 % from 0.6 V to 1.2 V. Switch on the stacked transistor.';
        } else if (stack(vc, 0.8)[1] < vsat + 0.02) {
            t = `With its gate this low, the stacked transistor leaves the lower drain only ${(stack(vc, 0.8)[1] * 1000).toFixed(0)} mV, while the lower transistor needs about ${(vsat * 1000).toFixed(0)} mV to stay saturated. It drops out, and the copy sags. Raise V<sub>C</sub>.`;
        } else if (hold > 0.4) {
            t = `Flat: the lower drain moves by only ${((stack(vc, 1.2)[1] - stack(vc, 0.6)[1]) * 1000).toFixed(0)} mV while the output swings by 600 mV. But the copy only holds from ${hold.toFixed(2)} V up. Does V<sub>C</sub> have to be this high?`;
        } else {
            t = `Flat, and it holds down to ${hold.toFixed(2)} V: V<sub>C</sub> gives the lower transistor just enough drain voltage and leaves the rest to the output. (Why does the flat copy sit a little below 10 µA? Question 3 below.)`;
        }
        $('.say').innerHTML = t;
    };
    stIn.addEventListener('change', upd);
    vcIn.addEventListener('input', upd);
    upd();
}

// Module 3: a common-source amplifier with a resistor or a current-source
// load.
export function amplifier(root, { plot }) {
    const $ = s => root.querySelector(s);
    const vinIn = $('.vin'), cv = $('canvas');
    // The PMOS load reuses the NMOS model (same strength), mirrored to the
    // supply.
    const vg0 = vgDiode(T0);
    const loads = { res: v => (VDD - v) / 60e3, cs: v => idModel(vg0, VDD - v, T0) };
    // Output voltage at which input transistor and load carry the same
    // current.
    const vout = (vin, L) => solve(m => idModel(vin, m, T0) - loads[L](m), 0, VDD);
    const xs = [];
    for (let v = 0.3; v <= 0.7001; v += 0.001) xs.push(+v.toFixed(3));
    const upd = () => {
        const L = $('input[type="radio"]:checked').value, vin = +vinIn.value, vo = vout(vin, L);
        const ys = xs.map(v => vout(v, L));
        const gain = (vout(vin - 0.0002, L) - vout(vin + 0.0002, L)) / 0.0004;
        const a = xs.find((v, i) => ys[i] < 1.0), b = xs.find((v, i) => ys[i] < 0.2);
        $('output').textContent = (vin * 1000).toFixed(1) + ' mV';
        plot(cv, { x0: 0.3, x1: 0.7, y0: 0, y1: 1.25, xl: 'input voltage (V)', yl: 'output voltage (V)',
            xf: v => v.toFixed(2), yf: v => v.toFixed(1), bands: [{ y0: 0.2, y1: 1.0, color: '--sat-soft' }],
            series: [{ x: xs, y: ys, color: L === 'res' ? '--n' : '--sat' }], markers: [{ x: vin, y: vo }] });
        $('.r-out').textContent = vo.toFixed(3) + ' V';
        $('.r-gain').textContent = gain.toFixed(1) + ' V/V';
        $('.r-win').textContent = (a !== undefined && b !== undefined) ? ((b - a) * 1000).toFixed(0) + ' mV' : '-';
        let t;
        if (vo > 1.0 || vo < 0.2) {
            t = `The output sits at ${vo.toFixed(2)} V, outside the green band where the amplifier works. Move the input until the marker is on the steep part.`;
        } else if (L === 'res') {
            t = `A gain of ${gain.toFixed(1)}: one millivolt at the input moves the output by ${gain.toFixed(1)} mV. For more, the resistor would have to be larger, but the bias current already drops ${(VDD - vo).toFixed(2)} V across it.`;
        } else {
            t = `A gain of ${gain.toFixed(1)}. Use the ±1 mV buttons: each step moves the output by about ${gain.toFixed(0)} mV. The whole useful range of the input is only ${((b - a) * 1000).toFixed(0)} mV wide.`;
        }
        $('.say').textContent = t;
    };
    vinIn.addEventListener('input', upd);
    root.querySelectorAll('input[type="radio"]').forEach(r => r.addEventListener('change', upd));
    nudges(root, vinIn, upd);
    upd();
}
