# SPDX-FileCopyrightText: 2026 ORDeC contributors
# SPDX-License-Identifier: Apache-2.0

"""
Lesson checks for the 'digital_circuits' course (Digital Circuit Explorer).

As in the analog_circuits course, the checks appear below the lab's code in
the module pages (guide/*.html), which hold the task itself, and measure
behavior only: the student chooses the circuit.

All lessons use the IHP SG13G2 130nm technology (sg13_lv devices) with a
supply of 1.2 V.
"""

import numpy as np

from ordec.core import *
from ordec.sim import Simulator
from ordec.lib import ihp130

from ..common import blocked_passfails, error_text

VDD = 1.2


def crossing(x, y, level=VDD/2, rising=False, start=None):
    """First x (beyond start) at which y crosses level in the given
    direction, linearly interpolated; None if it never does."""
    x, d = np.asarray(x, float), np.asarray(y, float) - level
    if rising:
        d = -d
    found = (d[:-1] > 0) & (d[1:] <= 0)
    if start is not None:
        found &= x[1:] > start
    if not found.any():
        return None
    i = np.argmax(found)
    return float(x[i] + d[i] / (d[i] - d[i+1]) * (x[i+1] - x[i]))


def threshold(vin, vout):
    """Switching threshold: the input voltage at which vout == vin, or None."""
    return crossing(vin, np.asarray(vout) - np.asarray(vin), level=0)


def noise_margins(vin, vout):
    """(low, high) noise margins of a transfer curve, between the points
    where its slope is -1."""
    vin, vout = np.asarray(vin, float), np.asarray(vout, float)
    steep = np.flatnonzero(np.gradient(vout, vin) < -1)
    a, b = steep[0], steep[-1]
    return vin[a] - vout[b], vout[a] - vin[b]


def edge_delays(t, a, y):
    """Delays (seconds) from the rising and the falling edge of a to the
    edges of an inverted y, at half the supply; None where y has no such
    edge."""
    delays = []
    for rising in (True, False):
        t_a = crossing(t, a, rising=rising)
        t_y = crossing(t, y, rising=not rising, start=t_a)
        delays.append(None if t_y is None else t_y - t_a)
    return delays


def gate_area(schematic):
    """Summed W x L of the transistors in a schematic, with the cells in
    it."""
    area = 0.0
    for inst in schematic.all(SchemInstance):
        c = inst.symbol.cell
        if isinstance(c, (ihp130.Nmos, ihp130.Pmos)):
            area += float(c.w) * float(c.l) * c.m
        elif hasattr(c, 'schematic'):
            area += gate_area(c.schematic)
    return area


# Module D1, lesson 1: A gate that says no
# ----------------------------------------

def gen_inverter_build(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        labels = [
            "Input low: output high (≥ 1.15 V)",
            "Input high: output low (≤ 0.05 V)",
            "No current at rest (≤ 10 nA from the supply in both states)",
        ]
        hints = [
            "Something has to connect `y` to `vdd` while the input is low. "
            "Which transistor conducts when its gate is at 0 V?",
            "Something has to connect `y` to `vss` while the input is high. "
            "The NMOS does that: gate on `a`, source and bulk on `vss`.",
            "The supply must never see a path to ground. Whatever pulls `y` "
            "up has to turn off completely once the input is high.",
        ]

        try:
            v_y, i_vdd = [], []
            for a in (0, 1):
                h = g['InvTb'](a=a).sim_op
                v_y.append(float(h.y.voltage[0]))
                i_vdd.append(abs(float(h.vdd_src.p.current[0])))
        except Exception:
            blocked_passfails(report, labels, hints,
                "The testbench does not simulate.\n\n" + error_text())
            return report

        report.passfail(labels[0], v_y[0] >= 1.15, hint=hints[0],
            instructions=f"With a = 0 V, V(y) = {v_y[0]:.3f} V.")
        # With the output stuck at 0 V, neither this level nor the missing
        # current mean anything yet.
        switches = v_y[0] - v_y[1] >= 0.1
        report.passfail(labels[1], switches and v_y[1] <= 0.05, hint=hints[1],
            instructions=f"With a = 1.2 V, V(y) = {v_y[1]:.3f} V."
            + ("" if switches else " The output does not react to the input "
                "yet."))
        report.passfail(labels[2], switches and max(i_vdd) <= 10e-9,
            hint=hints[2], instructions="Supply current: "
            f"{i_vdd[0]*1e9:.3g} nA with a = 0 V, {i_vdd[1]*1e9:.3g} nA with "
            "a = 1.2 V." + ("" if switches else " It counts once the output "
                "switches."))
        return report
    return lesson


# Module D1, lesson 2: Switching in the middle
# --------------------------------------------

def gen_inverter_threshold(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        labels = [
            "report_vtc sweeps the input from 0 V to 1.2 V",
            "report_vtc plots the output voltage",
            "Switching threshold at 0.6 V (±10 mV)",
        ]
        hints = [
            "Add `viewgen sim_vtc(self) -> Simulation:` with "
            "`.simulate().dc_sweep(self.schematic.a_src, 0, 1.2, 121)`, and "
            "`viewgen report_vtc(self) -> Report:` starting with "
            "`sim = self.sim_vtc`.",
            "`.plot2d(sim.sweep, (\"y\", sim.y.voltage))` plots the output "
            "against the input.",
            "Below 0.6 V, the NMOS wins too early: the PMOS needs more width. "
            "Above, it has too much. Keep both transistors at `$l=130n`.",
        ]

        try:
            plots = [e for e in g['InvTb']().report_vtc.elements()
                if isinstance(e, Plot2D)]
            if not plots:
                raise ValueError("report_vtc contains no plot yet.")
        except Exception:
            blocked_passfails(report, labels[:2], hints[:2],
                "`InvTb().report_vtc` does not produce a plot yet.\n\n"
                + error_text())
        else:
            xs = [p.x.to_numpy() for p in plots]
            report.passfail(labels[0],
                any(x.min() <= 0.05 and x.max() >= 1.15 for x in xs),
                hint=hints[0], instructions="The x axis of the plot should "
                "span the sweep of the input voltage.")
            ys = [s.values.to_numpy() for p in plots for s in p.series()]
            report.passfail(labels[1],
                any(y[0] >= 1.15 and abs(y[-1]) <= 0.05 for y in ys),
                hint=hints[1], instructions="No series in the plot falls "
                "from 1.2 V to 0 V like the output voltage.")

        # Measured independently of the student's own sweep.
        try:
            sch = g['InvTb']().schematic
            h = SimHierarchy.from_schematic(sch)
            Simulator(h).dc_sweep(sch.a_src, 0, 1.2, 241)
            vin, vout = np.array(h.a.voltage), np.array(h.y.voltage)
            v_th = threshold(vin, vout)
        except Exception:
            blocked_passfails(report, labels[2:], hints[2:],
                "The testbench does not simulate.\n\n" + error_text())
            return report
        if v_th is None:
            blocked_passfails(report, labels[2:], hints[2:],
                "The output never crosses the input voltage: this circuit is "
                "no inverter.")
            return report
        centered = abs(v_th - 0.6) <= 0.01
        report.passfail(labels[2], centered, hint=hints[2],
            instructions=f"The output equals the input at {v_th*1e3:.0f} mV.")
        if centered:
            low, high = noise_margins(vin, vout)
            report.markdown(f"Noise margins of your inverter: "
                f"**{low*1e3:.0f} mV** for a low and **{high*1e3:.0f} mV** "
                f"for a high input. Transistor area: "
                f"{gate_area(sch)*1e12:.2f} µm².")
        return report
    return lesson


# Module D1, deep dive: Driving a bond pad
# ----------------------------------------

def gen_inverter_driver(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        labels = [
            "y is the inverse of a",
            "y follows vin within 400 ps on both edges",
            "source (one unit inverter) and pad (2 pF) unchanged",
        ]
        hints = [
            "Every inverter in the chain flips the signal once more, so an "
            "odd number of them is needed.",
            "One large inverter is fast at the pad but slow to get going: "
            "the unit inverter in front has to charge its gates. Get from "
            "small to large in several steps.",
            "Only the cell `Driver` is yours to change in this lab.",
        ]

        try:
            sch = g['DriverTb']().schematic
            fixed = (gate_area(sch.source.symbol.cell.schematic) < 0.33e-12
                and float(sch.pad.symbol.cell.c) == 2e-12)
            h = g['DriverTb']().sim_tran
            t, vin, a, y = (np.array(x, float) for x in
                (h.time, h.vin.voltage, h.a.voltage, h.y.voltage))
            size = gate_area(sch.dut.symbol.cell.schematic) / 0.325e-12
        except Exception:
            blocked_passfails(report, labels, hints,
                "The testbench does not simulate.\n\n" + error_text())
            return report

        # y is sampled just before each edge of vin: at 1 ns and 11 ns.
        before = [float(np.interp(x, t, y)) for x in (1e-9, 11e-9)]
        inverts = before[0] <= 0.2 and before[1] >= 1.0
        report.passfail(labels[0], inverts, hint=hints[0],
            instructions=f"vin low (a high): V(y) = {before[0]:.2f} V. vin "
            f"high (a low): V(y) = {before[1]:.2f} V.")
        if inverts:
            # vin, a and y: y has the polarity of vin.
            delays = edge_delays(t, vin, VDD - y)
            worst = max(d or np.inf for d in delays)
            report.passfail(labels[1], worst <= 400e-12, hint=hints[1],
                instructions=f"Delay of the rising edge {delays[0]*1e12:.0f} "
                f"ps, of the falling edge {delays[1]*1e12:.0f} ps. Your "
                f"driver is as large as {size:.0f} unit inverters.")
        else:
            blocked_passfails(report, labels[1:2], hints[1:2],
                "The delay counts once the output is right.")
        report.passfail(labels[2], fixed, hint=hints[2])
        return report
    return lesson
