# SPDX-FileCopyrightText: 2026 ORDeC contributors
# SPDX-License-Identifier: Apache-2.0

"""
Lesson checks for the 'analog_circuits' course (Analog Circuit Explorer).

The course is the hands-on half of a web-based course: the web pages pose
a question, the student builds a circuit answering it here, and only then
does the web page reveal the standard solution. The student therefore
chooses the topology, so the checks measure behavior only: currents and
voltages in the given testbenches, never which devices sit where. (The
one exception are constraints the lesson fixes, such as the wire resistor
of the ground wire lesson.)

Each lesson emits a fixed number of PassFail elements in every state, and
a simulation failing on an unfinished circuit explains itself instead of
showing a traceback, as in the other courses (see common.py).

Every lesson is self-contained: it brings all the cells it needs and never
depends on the student's work in another lesson. Some lessons compare the
student's version against an example design (examples.ord: within spec, but
beatable) in a table, without making it a pass/fail criterion.

All lessons use the IHP SG13G2 130nm technology (sg13_lv devices) with a
nominal supply of 1.2 V.
"""

import numpy as np

from ordec.core import *
from ordec.sim import Simulator
from ordec.lib import Res
from ordec.lib import ihp130

from ..common import exception_text, blocked_passfails

IREF = 10e-6


def pin_nets(inst):
    """Maps pin names of a SchemInstance to the nets they connect to."""
    return {c.there.full_path_str(): c.here for c in inst.conns()}


def out_current(h, src):
    """Current the circuit draws out of the voltage source src (positive)."""
    return [-float(i) for i in getattr(h, src).p.current]


def unfinished_text(what):
    return ("The simulation failed. Usually this means that " + what +
        " is not finished yet: every port needs a path for its current.\n\n"
        + exception_text())


# Module 0, lesson 1: Meet the transistor
# ----------------------------------------

def gen_orient_transistor(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            **Make the transistor `m1` carry 10 µA.** `Tb` holds its drain
            at 0.6 V with `vd_src`; you choose its gate voltage with the
            parameter `$dc` of `vg_src`, at the EDIT HERE marker.

            Change the value (`400m` means 400 mV), and watch the operating
            point `Tb().sim_op` update: it shows the voltage of every net and
            the current through every pin. The current flowing into the
            drain of `m1` comes out of `vd_src`.
        """)

        labels = [
            "m1 carries 10 µA (±3 %)",
            "Drain at 0.6 V, m1 unchanged (1 µm × 1 µm)",
        ]
        hints = [
            "More gate voltage, more current. Halve the distance to the "
            "target with each try; the window is only a few millivolts "
            "wide.",
            "Only the gate voltage is yours to change in this lesson.",
        ]

        try:
            sch = g['Tb']().schematic
            m1 = sch.m1.symbol.cell
            fixed = (float(sch.vd_src.symbol.cell.dc) == 0.6
                and float(m1.w) == 1e-6 and float(m1.l) == 1e-6 and m1.m == 1)
            h = g['Tb']().sim_op
            v_g = float(h.vg.voltage[0])
            i_d = out_current(h, 'vd_src')[0]
        except Exception:
            blocked_passfails(report, labels, hints,
                "The testbench does not simulate.\n\n" + exception_text())
            return report

        report.passfail(labels[0], abs(i_d / IREF - 1) <= 0.03,
            hint=hints[0], instructions=f"At V(vg) = {v_g*1000:.1f} mV, m1 "
            f"carries {i_d*1e6:.3g} µA.")
        report.passfail(labels[1], fixed, hint=hints[1],
            instructions="Keep `vd_src` at 0.6 V and `m1` at 1 µm × 1 µm.")
        return report
    return lesson


# Module 0, lesson 2: Your first sweep
# ------------------------------------

def gen_orient_sweep(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            One gate voltage gives one current. To see how the transistor
            behaves, sweep the gate: **add a DC sweep `sim_id` of `vg_src`
            from 0 V to 1.2 V to `Tb`, and a report `report_id` plotting
            the drain current of `m1` against the gate voltage on a
            logarithmic current axis.** Pick the shape you expect on the
            course page first.

            A DC sweep is a view generator returning a `Simulation`:
            `.simulate().dc_sweep(self.schematic.vg_src, 0, 1.2, 121)`. A
            report is one returning a `Report`, which plots with
            `.plot2d(x, (name, values), yscale='log')`. In the report, the
            sweep is `self.sim_id`; its swept voltage is `sim.sweep` and the
            current out of `vd_src` is `sim.vd_src.p.current` (negative, as
            in the operating point).
        """)

        labels = [
            "report_id sweeps the gate from 0 V to 1.2 V",
            "report_id plots the drain current",
            "report_id uses a logarithmic current axis",
        ]
        hints = [
            "Add `viewgen sim_id(self) -> Simulation:` with the DC sweep "
            "above, and `viewgen report_id(self) -> Report:` starting with "
            "`sim = self.sim_id`.",
            "A logarithmic axis needs positive values: plot "
            "`[-i for i in sim.vd_src.p.current]`.",
            "Pass `yscale='log'` to `.plot2d(...)`.",
        ]

        try:
            plots = [e for e in g['Tb']().report_id.elements()
                if isinstance(e, Plot2D)]
            if not plots:
                raise ValueError("report_id contains no plot yet.")
        except Exception:
            blocked_passfails(report, labels, hints,
                "`Tb().report_id` does not produce a plot yet.\n\n"
                + exception_text())
            return report

        xs = [p.x.to_numpy() for p in plots]
        report.passfail(labels[0],
            any(x.min() <= 0.05 and x.max() >= 1.15 for x in xs),
            hint=hints[0], instructions="The x axis of the plot should span "
            "the sweep of the gate voltage.")
        # The drain current peaks at about 120 µA at 1.2 V.
        peaks = [s.values.to_numpy().max() for p in plots for s in p.series()]
        report.passfail(labels[1], any(50e-6 <= m <= 500e-6 for m in peaks),
            hint=hints[1], instructions="No series in the plot looks like "
            "the drain current (positive, up to about 120 µA).")
        report.passfail(labels[2],
            any(p.yscale == ScaleType.Log for p in plots), hint=hints[2],
            instructions="The current axis is still linear.")
        return report
    return lesson


# Module 1, lesson 1: Copying a current
# -------------------------------------

def gen_mirror_build(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            **Question:** a reference source delivers one accurate
            10 µA into `iin`. Two blocks need copies of it: one needs
            the same 10 µA, the other needs 40 µA.

            **Build the cell `Mirror` at the EDIT HERE marker** so that
            `iout1` sinks 10 µA and `iout4` sinks 40 µA, both towards
            `vss`. `MirrorTb` feeds the reference current and holds both
            outputs at 0.6 V, as the blocks would.

            You have the `Nmos` transistor at hand, with the parameters
            `$w` (width), `$l` (length) and `$m` (number of identical
            devices in parallel), for example:

            ```
            Nmos n0: .$w=1u; .$l=1u; .d -- iin; .g -- iin; .s -- vss; .b -- vss; .pos=(6,3)
            ```

            The connections in this example are only there to show the
            syntax. Think about what the circuit needs before you copy
            them. The course page has guiding questions and hints. Once
            all checks pass, go back to the course page for the reveal.
        """)

        labels = [
            "Reference input biased",
            "1x output: 10 µA (±5 %) at 0.6 V",
            "4x output: 40 µA (±5 %) at 0.6 V",
            "Copies hold down to 0.3 V (≥ 90 %)",
        ]
        hints = [
            "The reference current flows into `iin` and has to find a "
            "path to `vss`. The voltage at which `iin` settles is the "
            "information the outputs can share.",
            "A transistor that shares the gate voltage of the transistor "
            "carrying the reference current carries the same current, "
            "if it is the same device in the same conditions.",
            "Four times the current means four copies of the same device. "
            "A single four times wider transistor is not quite the same "
            "thing; try both and compare.",
            "An output transistor needs a minimum drain voltage to stay "
            "saturated. If the current collapses at 0.3 V, lower the "
            "overdrive of all devices together.",
        ]

        try:
            h = g['MirrorTb']().sim_op
            v_iin = float(h.iin.voltage[0])
            i1 = out_current(h, 'vout1_src')[0]
            i4 = out_current(h, 'vout4_src')[0]
            h_low = g['MirrorTb'](vout=R('0.3')).sim_op
            i1_low = out_current(h_low, 'vout1_src')[0]
            i4_low = out_current(h_low, 'vout4_src')[0]
        except Exception:
            blocked_passfails(report, labels, hints,
                unfinished_text("the mirror"))
            return report

        report.passfail(labels[0], 0.2 < v_iin < 1.0, hint=hints[0],
            instructions=f"V(iin) = {v_iin:.3f} V (expected 0.2 V ... "
            "1.0 V). At 0 V the current finds no transistor to flow "
            "through; at 1.2 V it finds no path at all.")
        report.passfail(labels[1], abs(i1 / IREF - 1) <= 0.05,
            hint=hints[1],
            instructions=f"I(iout1) = {i1*1e6:.2f} µA.")
        report.passfail(labels[2], abs(i4 / (4*IREF) - 1) <= 0.05,
            hint=hints[2],
            instructions=f"I(iout4) = {i4*1e6:.2f} µA.")
        report.passfail(labels[3],
            i1_low >= 0.9 * IREF and i4_low >= 0.9 * 4*IREF,
            hint=hints[3],
            instructions=f"At 0.3 V: I(iout1) = {i1_low*1e6:.2f} µA, "
            f"I(iout4) = {i4_low*1e6:.2f} µA.")
        return report
    return lesson


# Module 1, lesson 2: A mirror with any ratio
# --------------------------------------------

def mirror_metrics(tb_cell):
    """
    Datasheet numbers of a Mirror(ratio=4) in its testbench tb_cell:
    device area, copy error at 0.6 V, and the current at 0.3 V and at
    1.2 V relative to the current at 0.6 V (headroom and flatness).
    """
    tb = tb_cell(ratio=4)
    area = 0.0
    dut = tb.schematic.dut.symbol.cell
    for inst in dut.schematic.all(SchemInstance):
        c = inst.symbol.cell
        if isinstance(c, (ihp130.Nmos, ihp130.Pmos)):
            area += float(c.w) * float(c.l) * c.m
    h = SimHierarchy.from_schematic(tb.schematic)
    Simulator(h).dc_sweep(tb.schematic.vout_src, 0, 1.2, 25)
    v = [float(x) for x in h.iout.voltage]
    i = out_current(h, 'vout_src')
    i06 = float(np.interp(0.6, v, i))
    return {
        'area': area,
        'error': i06 / (4*IREF) - 1,
        'headroom': float(np.interp(0.3, v, i)) / i06,
        'flatness': float(np.interp(1.2, v, i)) / i06,
    }


def comparison_table(own, example):
    """Markdown table comparing the student's mirror with the example."""
    rows = [
        ("Device area", 'area', lambda x: f"{x*1e12:.1f} µm²",
            lambda m: m['area']),
        ("Copy error at 0.6 V", 'error', lambda x: f"{x*100:+.1f} %",
            lambda m: abs(m['error'])),
        ("I(0.3 V) / I(0.6 V)", 'headroom', lambda x: f"{x:.3f}",
            lambda m: 1 - m['headroom']),
        ("I(1.2 V) / I(0.6 V)", 'flatness', lambda x: f"{x:.3f}",
            lambda m: m['flatness'] - 1),
    ]
    lines = ["| Mirror(ratio=4) | Yours | Example design |",
        "|---|---|---|"]
    for label, key, fmt, cost in rows:
        # Mark the better value; a difference below 1 % counts as a tie.
        a, b = cost(own), cost(example)
        mark_own = " ✓" if a < b - 0.01 * abs(b) else ""
        mark_def = " ✓" if b < a - 0.01 * abs(a) else ""
        lines.append(f"| {label} | {fmt(own[key])}{mark_own} "
            f"| {fmt(example[key])}{mark_def} |")
    return "\n".join(lines)


def gen_mirror_ratio(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            A mirror is more useful if its ratio is not hard-wired. **Turn
            `Mirror` into a cell with an integer parameter `ratio` and a single
            output `iout`** that copies `ratio` times the current into
            `iin`. `MirrorTb` already instantiates it as
            `Mirror(ratio=...)`, so its schematic shows an error until
            `Mirror` has both.

            Parameters are declared at the top of a cell, like the
            `ratio` of `MirrorTb`, and read as `self.ratio` inside its
            view generators.

            **Then add a DC sweep `sim_iv` of `vout_src` from 0 V to
            1.2 V to `MirrorTb`, and a report `report_iv` plotting the
            output current against the output voltage.** Pick the shape
            you expect on the course page before you look at the result.
            The sweep variable of a DC sweep is `sim.sweep`; the current
            through `vout_src` is `sim.vout_src.p.current` (negative,
            since the mirror draws it out of the source).
        """)

        labels = [
            "Mirror(ratio=n) copies n x 10 µA (±5 %) for n = 1, 2, 4",
            "report_iv sweeps the output from 0 V to 1.2 V",
            "report_iv plots the output current",
        ]
        hints = [
            "Declare `ratio = Parameter(int, default=1)` in `Mirror` and "
            "use `self.ratio` where the output transistor needs it. The "
            "symbol needs the port `iout` instead of `iout1` and `iout4`.",
            "Add `viewgen sim_iv(self) -> Simulation:` with "
            "`.simulate().dc_sweep(self.schematic.vout_src, 0, 1.2, 61)` "
            "and plot against `sim.sweep` in `report_iv`.",
            "A series can be a pair of a name and values, e.g. "
            "`(\"iout\", [-i for i in sim.vout_src.p.current])`.",
        ]

        copy_ok = False
        try:
            measured = []
            for n in (1, 2, 4):
                h = g['MirrorTb'](ratio=n).sim_op
                measured.append((n, out_current(h, 'vout_src')[0]))
            copy_ok = all(abs(i / (n*IREF) - 1) <= 0.05
                for n, i in measured)
            report.passfail(labels[0], copy_ok, hint=hints[0],
                instructions="Measured: " + ", ".join(
                    f"ratio={n}: {i*1e6:.2f} µA" for n, i in measured)
                    + ".")
        except Exception:
            report.passfail(labels[0], False, hint=hints[0],
                instructions="`MirrorTb` cannot simulate `Mirror(ratio=n)` "
                "yet: the mirror needs the parameter `ratio` and the single "
                "output port `iout`.\n\n" + exception_text())

        try:
            plots = [e for e in g['MirrorTb']().report_iv.elements()
                if isinstance(e, Plot2D)]
            if not plots:
                raise ValueError("report_iv contains no plot yet.")
        except Exception:
            blocked_passfails(report, labels[1:], hints[1:],
                "`MirrorTb().report_iv` does not produce a plot yet.\n\n"
                + exception_text())
        else:
            xs = [p.x.to_numpy() for p in plots]
            report.passfail(labels[1],
                any(x.min() <= 0.05 and x.max() >= 1.15 for x in xs),
                hint=hints[1], instructions="The x axis of the plot "
                "should span the sweep of the output voltage.")
            # A current series of the mirror peaks between 5 µA (ratio 1,
            # low output voltage) and 100 µA; voltages are far larger.
            peaks = [np.abs(s.values.to_numpy()).max()
                for p in plots for s in p.series()]
            report.passfail(labels[2],
                any(5e-6 <= m <= 100e-6 for m in peaks), hint=hints[2],
                instructions="No series in the plot looks like the output "
                "current (a few to a few tens of µA).")

        if copy_ok:
            from . import examples
            try:
                table = comparison_table(mirror_metrics(g['MirrorTb']),
                    mirror_metrics(examples.MirrorTb))
            except Exception:
                table = exception_text()
            report.markdown("""
                **Your mirror against the example design.** Both meet
                the specs. ✓ marks the better value. The example is
                built from square 2 µm × 2 µm units; there is a design
                that is smaller and more accurate at the same time.
            """)
            report.markdown(table)
        return report
    return lesson


# Module 1, lesson 3: Deep dive: a long ground wire
# -------------------------------------------------

WIRE_IREFS = ('5u', '10u', '20u')


def gen_mirror_wire(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            The mirror below is the one you built, but on the chip, the
            4x block sits far away. Its ground wire has a resistance of
            500 Ω, modeled by `rwire`. The block designer complains:
            *"The 4x output is too low, and it gets worse at higher
            currents."*

            **Find out why, and change the mirror so that the 4x output
            is again four times the 1x output, for reference currents
            from 5 µA to 20 µA.** The wire is part of the layout: you
            cannot remove it or change its value.
        """)

        labels = [
            "Wire resistance in place",
            "1x output tracks the reference (±10 %)",
            "4x output = 4 x 1x output (±3 %)",
        ]
        hints = [
            "Keep `rwire` at 500 Ω between the source of the 4x "
            "transistor and `vss`.",
            "The 1x output should still copy the reference current at "
            "every reference current.",
            "A mirror copies the gate-source voltage, not the current. "
            "Which voltage does the 4x transistor see across its gate and "
            "source, compared with the reference? A fix that holds at all "
            "currents treats every transistor the same way.",
        ]

        def wire_ok():
            sch = g['Mirror']().schematic
            try:
                rwire = sch.rwire
            except Exception:
                return False, "There is no resistor named `rwire` anymore."
            cell = rwire.symbol.cell
            nets = pin_nets(rwire)
            if not isinstance(cell, Res) or float(cell.r) != 500:
                return False, "`rwire` must be a 500 Ω resistor."
            if sch.vss not in nets.values():
                return False, "`rwire` must connect to `vss`."
            far = [n for n in nets.values() if n != sch.vss]
            # The 4x transistor is the one whose drain is iout4:
            srcs = [pin_nets(i).get('s') for i in sch.all(SchemInstance)
                if pin_nets(i).get('d') == sch.iout4]
            if not far or far[0] not in srcs:
                return False, ("`rwire` must sit between the source of the "
                    "4x transistor and `vss`.")
            return True, "The wire is in place."

        try:
            passed, text = wire_ok()
        except Exception:
            passed, text = False, exception_text()
        report.passfail(labels[0], passed, instructions=text,
            hint=hints[0])

        try:
            rows = []
            for iref in WIRE_IREFS:
                h = g['MirrorTb'](iref=R(iref)).sim_op
                rows.append((float(R(iref)),
                    out_current(h, 'vout1_src')[0],
                    out_current(h, 'vout4_src')[0]))
        except Exception:
            blocked_passfails(report, labels[1:], hints[1:],
                unfinished_text("the mirror"))
            return report

        table = ["| Reference | 1x output | 4x output | 4x / 1x |",
            "|---|---|---|---|"]
        for iref, i1, i4 in rows:
            table.append(f"| {iref*1e6:g} µA | {i1*1e6:.2f} µA "
                f"| {i4*1e6:.2f} µA | {i4/i1:.3f} |")
        report.passfail(labels[1],
            all(abs(i1 / iref - 1) <= 0.1 for iref, i1, _ in rows),
            hint=hints[1], instructions="See the table below.")
        report.passfail(labels[2],
            all(abs(i4 / i1 / 4 - 1) <= 0.03 for _, i1, i4 in rows),
            hint=hints[2], instructions="See the table below.")
        report.markdown("\n".join(table))
        return report
    return lesson


# Module 2: cascodes
# ------------------
# All three lessons measure a ratio-4 mirror in a testbench with an output
# source vout_src, swept over the full supply.

def sweep_iout(tb):
    """
    Sweeps the output of the testbench tb from 0 V to 1.2 V in 25 mV
    steps. Returns the output current as a function of the output voltage,
    and V(iin) at 0.8 V.
    """
    h = SimHierarchy.from_schematic(tb.schematic)
    Simulator(h).dc_sweep(tb.schematic.vout_src, 0, 1.2, 49)
    v = [float(x) for x in h.iout.voltage]
    i = out_current(h, 'vout_src')
    v_iin = float(np.interp(0.8, v, [float(x) for x in h.iin.voltage]))
    return (lambda x: float(np.interp(x, v, i))), v_iin


def device_area(cell):
    """Sum of w * l * m over the transistors of cell's schematic."""
    area = 0.0
    for inst in cell.schematic.all(SchemInstance):
        c = inst.symbol.cell
        if isinstance(c, (ihp130.Nmos, ihp130.Pmos)):
            area += float(c.w) * float(c.l) * c.m
    return area


def cascode_metrics(tb_cell, mirror_cell):
    """Datasheet numbers of mirror_cell(ratio=4) in tb_cell."""
    iout, v_iin = sweep_iout(tb_cell(ratio=4))
    return {
        'area': device_area(mirror_cell(ratio=4)),
        'error': iout(0.8) / (4*IREF) - 1,
        'headroom': iout(0.45) / iout(1.2),
        'flatness': iout(1.2) / iout(0.6),
        'v_iin': v_iin,
    }


def gen_cascode_build(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            **Question:** the 40 µA copy feeds a block whose voltage
            swings between 0.6 V and 1.2 V. Over that swing, the simple
            mirror's current changes by about 10 %, and the block needs
            it constant within 2 %.

            **Change `Mirror` at the EDIT HERE marker** so that its
            output current stays flat, without giving up the accuracy.
            `MirrorTb` uses `Mirror(ratio=4)` with the output at 0.8 V;
            the lesson sweeps the output from 0 V to 1.2 V.

            Try longer devices first and watch the table below: they help,
            but not enough. The course page asks what else could hold the
            output transistor's drain still.
        """)

        labels = [
            "Reference input biased (V(iin) ≤ 1.1 V)",
            "Output: 40 µA (±3 %) at 0.8 V",
            "Flat: I(1.2 V) / I(0.6 V) ≤ 1.02",
        ]
        hints = [
            "The reference current source needs some voltage across it: "
            "`iin` cannot climb all the way up to the 1.2 V supply.",
            "Every transistor of the output branch carries the full output "
            "current. Scale each of them with the ratio.",
            "The output current depends on the drain voltage of the output "
            "transistor. A second transistor stacked on top of it, with a "
            "fixed gate voltage, can absorb the output swing so that the "
            "drain below barely moves.",
        ]

        try:
            iout, v_iin = sweep_iout(g['MirrorTb']())
        except Exception:
            blocked_passfails(report, labels, hints,
                unfinished_text("the mirror"))
            return report

        flatness = iout(1.2) / iout(0.6)
        report.passfail(labels[0], 0.2 < v_iin <= 1.1, hint=hints[0],
            instructions=f"V(iin) = {v_iin:.3f} V.")
        report.passfail(labels[1], abs(iout(0.8) / (4*IREF) - 1) <= 0.03,
            hint=hints[1], instructions=f"I(0.8 V) = {iout(0.8)*1e6:.2f} µA.")
        report.passfail(labels[2], flatness <= 1.02, hint=hints[2],
            instructions=f"I(1.2 V) / I(0.6 V) = {flatness:.3f}.")
        report.markdown("| Output voltage | 0.3 V | 0.6 V | 0.8 V | 1.2 V |\n"
            "|---|---|---|---|---|\n| Output current | "
            + " | ".join(f"{iout(x)*1e6:.2f} µA" for x in (0.3, 0.6, 0.8, 1.2))
            + " |")
        return report
    return lesson


def gen_cascode_headroom(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            Below is a cascoded mirror biased by two stacked diodes: flat, but
            its output collapses below about 0.5 V, half the supply. The
            block designer now needs the 40 µA to hold down to 0.45 V.

            **Change `CascodeMirror` so that it keeps its flatness and
            holds down to 0.45 V, using at most 25 µm² of transistor
            area.** Widening all devices lowers the collapse voltage too,
            but costs more area than allowed. `Res` (parameter `$r`, pins
            `p` and `n`) is imported for you.
        """)

        labels = [
            "Output: 40 µA (±3 %) at 0.8 V",
            "Flat: I(1.2 V) / I(0.6 V) ≤ 1.01",
            "Holds down to 0.45 V (≥ 98 % of I(1.2 V))",
            "Transistor area ≤ 25 µm²",
        ]
        hints = [
            "Every transistor of the output branch carries the full output "
            "current. Scale each of them with the ratio.",
            "Keep the cascode transistor on top of the output transistor.",
            "The output needs V_GS of the cascode plus the drain voltage of "
            "the transistor below it. The stacked diodes put the cascode "
            "gate at two V_GS, which leaves the lower transistor far more "
            "drain voltage than it needs to stay saturated. Can you bias "
            "the cascode gate lower without a second diode?",
            "Area is the sum of w x l x m over all transistors. Resistors "
            "do not count.",
        ]

        try:
            own = cascode_metrics(g['CascodeMirrorTb'], g['CascodeMirror'])
        except Exception:
            blocked_passfails(report, labels, hints,
                unfinished_text("the mirror"))
            return report

        report.passfail(labels[0], abs(own['error']) <= 0.03,
            hint=hints[0], instructions=f"Error: {own['error']*100:+.1f} %.")
        report.passfail(labels[1], own['flatness'] <= 1.01, hint=hints[1],
            instructions=f"I(1.2 V) / I(0.6 V) = {own['flatness']:.4f}.")
        report.passfail(labels[2], own['headroom'] >= 0.98, hint=hints[2],
            instructions=f"I(0.45 V) / I(1.2 V) = {own['headroom']:.3f}.")
        report.passfail(labels[3], own['area'] <= 25.001e-12, hint=hints[3],
            instructions=f"Area: {own['area']*1e12:.1f} µm².")

        from . import examples
        try:
            example = cascode_metrics(examples.CascodeMirrorTb,
                examples.CascodeMirror)
        except Exception:
            report.markdown(exception_text())
            return report
        rows = [
            ("Device area", 'area', lambda x: f"{x*1e12:.1f} µm²",
                lambda x: x),
            ("Copy error at 0.8 V", 'error', lambda x: f"{x*100:+.1f} %",
                abs),
            ("I(0.45 V) / I(1.2 V)", 'headroom', lambda x: f"{x:.3f}",
                lambda x: 1 - x),
            ("I(1.2 V) / I(0.6 V)", 'flatness', lambda x: f"{x:.4f}",
                lambda x: x - 1),
            ("V(iin)", 'v_iin', lambda x: f"{x:.3f} V", lambda x: x),
        ]
        lines = ["| CascodeMirror(ratio=4) | Yours | Example design |",
            "|---|---|---|"]
        for label, key, fmt, cost in rows:
            # Mark the better value; a difference below 1 % is a tie.
            a, b = cost(own[key]), cost(example[key])
            mark_own = " ✓" if a < b - 0.01 * abs(b) else ""
            mark_def = " ✓" if b < a - 0.01 * abs(a) else ""
            lines.append(f"| {label} | {fmt(own[key])}{mark_own} "
                f"| {fmt(example[key])}{mark_def} |")
        report.markdown("**Your mirror against the example design.** "
            "✓ marks the better value. A lower V(iin) leaves more voltage "
            "for the reference current source.")
        report.markdown("\n".join(lines))
        return report
    return lesson


def gen_cascode_debug(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            A colleague built `CascodeMirror` below and reports: *"With
            `ratio=1` it is spot on. With `ratio=4` the output is a few
            percent low, but at least it is perfectly flat."*

            **Find the mistake and fix it.** The operating point
            `CascodeMirrorTb(ratio=4).sim_op` shows all node voltages,
            and the course page has guiding questions. Compare the two
            branches: which voltages should be equal?
        """)

        labels = [
            "ratio=n copies n x 10 µA (±2 %) at 0.8 V, for n = 1, 2, 4",
            "Flat: I(1.2 V) / I(0.6 V) ≤ 1.02 (ratio 4)",
        ]
        hints = [
            "In a mirror, the output copies the reference only if its "
            "transistors see the same voltages as those of the reference "
            "branch. Compare the voltage between the two stacked "
            "transistors in both branches.",
            "Keep the cascode transistor on top of the output transistor.",
        ]

        try:
            rows = [(n, out_current(g['CascodeMirrorTb'](ratio=n).sim_op,
                'vout_src')[0]) for n in (1, 2, 4)]
            iout, _ = sweep_iout(g['CascodeMirrorTb'](ratio=4))
        except Exception:
            blocked_passfails(report, labels, hints,
                unfinished_text("the mirror"))
            return report

        flatness = iout(1.2) / iout(0.6)
        report.passfail(labels[0],
            all(abs(i / (n*IREF) - 1) <= 0.02 for n, i in rows),
            hint=hints[0], instructions="See the table below.")
        report.passfail(labels[1], flatness <= 1.02, hint=hints[1],
            instructions=f"I(1.2 V) / I(0.6 V) = {flatness:.4f}.")
        report.markdown("| ratio | Output at 0.8 V | Error |\n|---|---|---|\n"
            + "\n".join(f"| {n} | {i*1e6:.2f} µA | {(i/(n*IREF)-1)*100:+.1f} % |"
                for n, i in rows))
        return report
    return lesson


# Module 3: the common-source amplifier
# -------------------------------------
# An amplifier's gain only exists at a bias point: the lessons look for the
# input voltage that puts the output at mid-supply (0.6 V) and measure there,
# instead of trusting a fixed input voltage.

def sweep_vin(tb, start, stop, n):
    h = SimHierarchy.from_schematic(tb.schematic)
    Simulator(h).dc_sweep(tb.schematic.vin_src, start, stop, n)
    return (np.array([float(x) for x in h.vin.voltage]),
        np.array([float(x) for x in h.vout.voltage]),
        np.array([-float(x) for x in h.vdd_src.p.current]))


def amp_metrics(tb):
    """
    Datasheet numbers of the amplifier in testbench tb at the input voltage
    that puts its output at 0.6 V, or None if the output never crosses
    0.6 V. A coarse 1 mV input sweep finds the crossing; a fine sweep of
    +-20 mV around it resolves gains up to a few hundred.
    """
    v, out, _ = sweep_vin(tb, 0, 1.2, 1201)
    cross = np.nonzero((out[:-1] - 0.6) * (out[1:] - 0.6) <= 0)[0]
    if len(cross) == 0:
        return None
    v0 = v[cross[0]]
    v, out, idd = sweep_vin(tb, v0 - 0.02, v0 + 0.02, 2001)
    gain = -np.gradient(out, v)
    k = int(np.argmin(np.abs(out - 0.6)))
    # Output range: the contiguous stretch around the bias point that keeps
    # at least half the gain.
    lo, hi = k, k
    while lo > 0 and gain[lo-1] >= 0.5 * gain[k]:
        lo -= 1
    while hi < len(v) - 1 and gain[hi+1] >= 0.5 * gain[k]:
        hi += 1
    return {
        'vin': float(v[k]),
        'gain': float(gain[k]),
        'range': (float(min(out[lo], out[hi])), float(max(out[lo], out[hi]))),
        'idd': float(idd[k]),
    }


def amp_passfails(report, m, labels, hints, min_gain):
    """The three amplifier checks shared by the gain and cascode lessons."""
    if m is None:
        report.passfail(labels[0], False, hint=hints[0],
            instructions="The output never crosses 0.6 V while the input "
            "sweeps from 0 V to 1.2 V.")
        blocked_passfails(report, labels[1:], hints[1:],
            "Without a bias point at 0.6 V there is no gain to measure.")
        return
    report.passfail(labels[0], True, hint=hints[0],
        instructions=f"V(vout) = 0.6 V at V(vin) = {m['vin']*1000:.1f} mV.")
    report.passfail(labels[1], m['gain'] >= min_gain, hint=hints[1],
        instructions=f"Gain: {m['gain']:.1f} V/V.")
    report.passfail(labels[2], m['idd'] <= 25e-6, hint=hints[2],
        instructions=f"Supply current: {m['idd']*1e6:.1f} µA.")


def gen_amp_build(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            **Question:** a sensor delivers a small voltage at `vin`, and
            the next block needs it at least 20 times larger at `vout`.
            The amplifier below does turn a change at `vin` into a larger,
            inverted change at `vout`, but by far not 20 times.

            **Change `Amp` at the EDIT HERE marker** so that its gain
            reaches 20 V/V at an output of 0.6 V. The lesson finds the
            input voltage that puts the output at 0.6 V by itself and
            measures the gain there. The 10 µA reference flows out of
            `ibias` through the PMOS diode `mp0`, so `ibias` sits one
            V_GS below `vdd`.

            `Pmos` works like `Nmos` with all voltages reversed: its source
            sits at the high end, at `vdd`.
        """)

        labels = [
            "Output crosses 0.6 V",
            "Gain ≥ 20 V/V at V(vout) = 0.6 V",
            "Supply current ≤ 25 µA (reference included)",
        ]
        hints = [
            "The input transistor must be able to pull `vout` towards `vss`, "
            "and the load must pull it towards `vdd`.",
            "The gain is the input transistor's transconductance times the "
            "resistance at `vout`. A larger resistor gives more gain, but "
            "the bias current must still flow through it: try 200 kΩ. What "
            "carries a fixed current, but looks like a very large resistance "
            "to changes?",
            "The amplifier itself should run on a copy of the 10 µA "
            "reference.",
        ]

        try:
            m = amp_metrics(g['AmpTb']())
        except Exception:
            blocked_passfails(report, labels, hints,
                unfinished_text("the amplifier"))
            return report
        amp_passfails(report, m, labels, hints, 20)
        return report
    return lesson


def amp_table(own, example):
    """Markdown table comparing the student's amplifier with the example."""
    rows = [
        ("Gain at 0.6 V", lambda m: f"{m['gain']:.1f} V/V",
            lambda m: -m['gain']),
        ("Output range (≥ half gain)", lambda m: f"{m['range'][0]:.2f} V "
            f"... {m['range'][1]:.2f} V",
            lambda m: m['range'][0] - m['range'][1]),
        ("Supply current", lambda m: f"{m['idd']*1e6:.1f} µA",
            lambda m: m['idd']),
        ("Device area", lambda m: f"{m['area']*1e12:.1f} µm²",
            lambda m: m['area']),
    ]
    lines = ["| Amp | Yours | Example design |", "|---|---|---|"]
    for label, fmt, cost in rows:
        # Mark the better value; a difference below 1 % is a tie.
        a, b = cost(own), cost(example)
        mark_own = " ✓" if a < b - 0.01 * abs(b) else ""
        mark_def = " ✓" if b < a - 0.01 * abs(a) else ""
        lines.append(f"| {label} | {fmt(own)}{mark_own} "
            f"| {fmt(example)}{mark_def} |")
    return "\n".join(lines)


def gen_amp_transfer(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            The amplifier below has a current-source load. Its gain
            depends on where it is biased, so measure all of it: **add a
            DC sweep `sim_tf` of `vin_src` from 0 V to 1.2 V to `AmpTb`,
            and a report `report_tf` plotting the output voltage against
            the input voltage.** Pick the shape you expect on the course
            page before you look at the result.

            The output voltage of a sweep is `sim.vout.voltage`. Use at
            least 601 points: the interesting part is narrow.

            Then try to beat the example design: the table below compares
            your `Amp` with it.
        """)

        labels = [
            "report_tf sweeps the input from 0 V to 1.2 V",
            "report_tf plots the output voltage",
        ]
        hints = [
            "Add `viewgen sim_tf(self) -> Simulation:` with "
            "`.simulate().dc_sweep(self.schematic.vin_src, 0, 1.2, 601)` "
            "and plot against `sim.sweep` in `report_tf`.",
            "A series can be a pair of a name and values, e.g. "
            "`(\"vout\", sim.vout.voltage)`.",
        ]

        try:
            plots = [e for e in g['AmpTb']().report_tf.elements()
                if isinstance(e, Plot2D)]
            if not plots:
                raise ValueError("report_tf contains no plot yet.")
        except Exception:
            blocked_passfails(report, labels, hints,
                "`AmpTb().report_tf` does not produce a plot yet.\n\n"
                + exception_text())
        else:
            xs = [p.x.to_numpy() for p in plots]
            report.passfail(labels[0],
                any(x.min() <= 0.05 and x.max() >= 1.15 for x in xs),
                hint=hints[0], instructions="The x axis of the plot should "
                "span the sweep of the input voltage.")
            # The output swings from near vdd to near vss.
            ys = [s.values.to_numpy() for p in plots for s in p.series()]
            report.passfail(labels[1],
                any(y.max() >= 1.0 and y.min() <= 0.2 for y in ys),
                hint=hints[1], instructions="No series in the plot looks "
                "like the output voltage (from near 1.2 V to near 0 V).")

        from . import examples
        try:
            own = amp_metrics(g['AmpTb']())
            example = amp_metrics(examples.AmpTb())
            if own is None:
                raise ValueError("The output of your Amp never crosses 0.6 V.")
            own['area'] = device_area(g['Amp']())
            example['area'] = device_area(examples.Amp())
            table = amp_table(own, example)
        except Exception:
            table = exception_text()
        report.markdown("""
            **Your amplifier against the example design.** ✓ marks the
            better value. Gain and output range are measured at the input
            voltage that puts the output at 0.6 V.
        """)
        report.markdown(table)
        return report
    return lesson


def gen_amp_cascode(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        report.markdown("""
            The next block needs a gain of 120 V/V, and no sizing of the
            amplifier below gets anywhere near it. **Raise the gain of
            `Amp` to 120 V/V at an output of 0.6 V.** `AmpTb` supplies two
            fixed gate voltages for cascode transistors: `vcn` at 0.8 V and
            `vcp` at 0.4 V.

            The table below shows the gain each time you change something.
            Which change helps most, and why?
        """)

        labels = [
            "Output crosses 0.6 V",
            "Gain ≥ 120 V/V at V(vout) = 0.6 V",
            "Supply current ≤ 25 µA (reference included)",
        ]
        hints = [
            "Each cascode transistor sits between its partner and `vout`.",
            "The gain is g_m times the resistance at `vout`, and that "
            "resistance is the NMOS side and the PMOS side in parallel. "
            "Cascoding one side helps only until the other side dominates.",
            "A cascode carries the same current as the transistor below it.",
        ]

        try:
            m = amp_metrics(g['AmpTb']())
        except Exception:
            blocked_passfails(report, labels, hints,
                unfinished_text("the amplifier"))
            return report
        amp_passfails(report, m, labels, hints, 120)
        if m is not None:
            report.markdown(f"| Gain | Output range (≥ half gain) |\n"
                f"|---|---|\n| {m['gain']:.1f} V/V | {m['range'][0]:.2f} V "
                f"... {m['range'][1]:.2f} V |")
        return report
    return lesson
