# SPDX-FileCopyrightText: 2026 ORDeC contributors
# SPDX-License-Identifier: Apache-2.0

"""
Lesson checks for the 'chip_layout' course (Layout Explorer).

As in the analog_circuits course, the checks appear below the lab's code in
the module pages (guide/*.html), which hold the task itself. They measure the
drawn transistor rather than comparing coordinates: the first lab from its
rectangles (with messages for beginners), the later ones with the design rule
check (DRC) and the comparison with the schematic (LVS) of the IHP SG13G2 PDK,
which take a few seconds.
"""

import re

from ordec.core import *
from ordec.lib import ihp130

from ..common import blocked_passfails, error_text

# Cells and views are cached, so this is the same subgraph that the lesson
# sources reference via SG13G2().layers.
layers = ihp130.SG13G2().layers


def rects_on(layout, layer):
    """All top-level rectangles of a layout on the given layer."""
    return [r.rect for r in layout.all(LayoutRect) if r.layer == layer]


def inside(a, b):
    return b.lx <= a.lx and a.ux <= b.ux and b.ly <= a.ly and a.uy <= b.uy


def touch(a, b):
    return a.lx <= b.ux and b.lx <= a.ux and a.ly <= b.uy and b.ly <= a.uy


def transistors(layout):
    """
    The transistors drawn as rectangles: (W, L, (region, region)) in nm for
    every GatPoly rectangle that crosses an Activ rectangle from edge to edge
    and leaves Activ on both sides, the source and drain regions.
    """
    found = []
    for a in rects_on(layout, layers.Activ):
        for p in rects_on(layout, layers.GatPoly):
            if p.ly <= a.ly and p.uy >= a.uy and a.lx < p.lx and p.ux < a.ux:
                found.append((a.uy - a.ly, p.ux - p.lx, (
                    Rect4I(a.lx, a.ly, p.lx, a.uy),
                    Rect4I(p.ux, a.ly, a.ux, a.uy))))
            elif p.lx <= a.lx and p.ux >= a.ux and a.ly < p.ly and p.uy < a.uy:
                found.append((a.ux - a.lx, p.uy - p.ly, (
                    Rect4I(a.lx, a.ly, a.ux, p.ly),
                    Rect4I(a.lx, p.uy, a.ux, a.uy))))
    return found


def terminal_metal(layout, region):
    """The Metal1 rectangles connected to a source or drain region through
    contacts."""
    metal = rects_on(layout, layers.Metal1)
    conts = [c for c in rects_on(layout, layers.Cont) if inside(c, region)]
    found = [m for m in metal if any(inside(c, m) for c in conts)]
    for m in found: # grows while metal touching it is added
        found += [n for n in metal if n not in found and touch(m, n)]
    return found


def size_text(found):
    if not found:
        return ("No transistor found: no `GatPoly` rectangle crosses an "
            "`Activ` rectangle from edge to edge with Activ left on both "
            "sides.")
    return "Found: " + ", ".join(f"W = {w} nm, L = {l} nm"
        for w, l, _ in found) + "."


def rule_text(category):
    """What a DRC rule demands: its description in the deck, without the
    section number, the repeated name and remarks in parentheses."""
    text = re.sub(r" \(.*\)", "", category.description)
    return re.sub(rf"^[\d. ]*({re.escape(category.name)} *:?)? *", "",
        text).rstrip(".")


def drc_passfail(report, label, hint, cell):
    """PassFail for a clean DRC, listing the violated rules."""
    try:
        drc = cell.drc
        rules = {c.name: rule_text(c) for c in drc.all(DrcCategory)}
        violated = [f"`{name}`: {rules[name]} ({n}x)"
            for name, n in drc.summary().items()]
        report.passfail(label, not violated, hint=hint,
            instructions="Violated rules:\n\n" + "\n".join(
                f"- {text}" for text in violated))
    except Exception:
        blocked_passfails(report, [label], [hint],
            "The design rule check did not run.\n\n" + error_text())


# Module L1, lesson 1: A transistor from rectangles
# -------------------------------------------------

def gen_transistor_draw(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        labels = [
            "One gate crosses the Activ from edge to edge",
            "W = 1 µm and L = 130 nm",
            "Source and drain each have a metal strip with contacts",
            "Source and drain are not connected to each other",
        ]
        hints = [
            "Add a `LayoutRect` on `layers.GatPoly` that starts below the "
            "Activ, ends above it, and leaves Activ free to its left and "
            "right.",
            "The current flows sideways, from the Activ on one side of the "
            "gate to the other. L is how far it flows below the gate, W how "
            "wide the path is.",
            "A `Cont` rectangle is always 160 nm × 160 nm. It has to lie "
            "completely on the source or drain region and completely below "
            "a `Metal1` rectangle.",
            "Use separate `Metal1` rectangles for the two sides.",
        ]

        try:
            layout = g['MyNmos']().layout
            found = transistors(layout)
        except Exception:
            blocked_passfails(report, labels, hints,
                "`MyNmos().layout` cannot be drawn.\n\n" + error_text())
            return report

        report.passfail(labels[0], len(found) == 1, hint=hints[0],
            instructions=size_text(found))
        if len(found) != 1:
            blocked_passfails(report, labels[1:], hints[1:],
                "This counts once there is exactly one transistor.")
            return report
        w, l, regions = found[0]
        report.passfail(labels[1], (w, l) == (1000, 130), hint=hints[1],
            instructions=size_text(found))
        conts = rects_on(layout, layers.Cont)
        wrong = [c for c in conts
            if (c.ux - c.lx, c.uy - c.ly) != (160, 160)]
        metal = [terminal_metal(layout, r) for r in regions]
        contacted = all(metal) and not wrong
        report.passfail(labels[2], contacted, hint=hints[2],
            instructions=f"{len(wrong)} contacts are not 160 nm × 160 nm."
                if wrong else "Contacted sides: "
                f"{sum(map(bool, metal))} of 2.")
        report.passfail(labels[3],
            contacted and not any(m in metal[1] for m in metal[0]),
            hint=hints[3], instructions="The same metal reaches both sides."
                if contacted else "This counts once both are contacted.")
        return report
    return lesson


# Module L1, lesson 2: Ready for the fab
# --------------------------------------

def gen_transistor_rules(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        labels = [
            "Still one NMOS with W = 1 µm and L = 130 nm",
            "Source and drain are contacted and separate",
            "No design rule violations",
        ]
        hints = [
            "The gate may move and grow longer, but it has to stay 130 nm "
            "wide and to cross the 1 µm of Activ.",
            "Keep at least one contact on each side, below its own strip of "
            "metal.",
            "Open the tab `MyNmos().drc`, expand a rule and click an entry: "
            "the layout opens with the place marked.",
        ]

        try:
            layout = g['MyNmos']().layout
            found = transistors(layout)
        except Exception:
            blocked_passfails(report, labels, hints,
                "`MyNmos().layout` cannot be drawn.\n\n" + error_text())
            return report

        report.passfail(labels[0], [f[:2] for f in found] == [(1000, 130)],
            hint=hints[0], instructions=size_text(found))
        conts = rects_on(layout, layers.Cont)
        metal = [[m for m in rects_on(layout, layers.Metal1)
            if any(inside(c, r) and touch(c, m) for c in conts)]
            for r in (found[0][2] if found else ())]
        report.passfail(labels[1], bool(metal) and all(metal)
            and not any(touch(m, n) for m in metal[0] for n in metal[1]),
            hint=hints[1])
        drc_passfail(report, labels[2], hints[2], g['MyNmos']())
        return report
    return lesson


# Module L1, deep dive: Folding a wide transistor
# -----------------------------------------------

def gen_transistor_fingers(g):
    @viewgen_noctx
    def lesson() -> Report:
        report = Report()
        labels = [
            "The layout matches the schematic: W = 4 µm, L = 130 nm (LVS)",
            "The Activ fits into 2.5 µm × 2.5 µm",
            "No design rule violations",
        ]
        hints = [
            "Transistors in parallel add up their W: gates connected to "
            "gates, sources to sources, drains to drains. Every terminal "
            "needs one pin, on metal.",
            "Two gates across 2 µm each make the same W as one gate across "
            "4 µm.",
            "Open the tab `WideNmos().drc`, expand a rule and click an "
            "entry: the layout opens with the place marked.",
        ]

        try:
            cell = g['WideNmos']()
            layout = cell.layout
            activ = rects_on(layout, layers.Activ)
            width = max(a.ux for a in activ) - min(a.lx for a in activ)
            height = max(a.uy for a in activ) - min(a.ly for a in activ)
            m1 = cell.schematic.m1.symbol.cell
            target = (float(m1.w) * m1.m, float(m1.l)) == (4e-6, 130e-9)
        except Exception:
            blocked_passfails(report, labels, hints,
                "`WideNmos().layout` cannot be drawn.\n\n" + error_text())
            return report

        try:
            matches = cell.lvs.clean()
            report.passfail(labels[0], target and matches, hint=hints[0],
                instructions=("LVS finds differences between the layout and "
                    "the schematic. " if target else "The schematic has to "
                    "stay at W = 4 µm and L = 130 nm. ") + size_text(
                    transistors(layout)))
        except Exception:
            blocked_passfails(report, labels[:1], hints[:1],
                "The comparison did not run.\n\n" + error_text())
        report.passfail(labels[1], max(width, height) <= 2500, hint=hints[1],
            instructions=f"The Activ measures {width/1e3:.2f} µm × "
            f"{height/1e3:.2f} µm.")
        drc_passfail(report, labels[2], hints[2], cell)
        return report
    return lesson
