"""Umzug des Bestands im Kern der eingebetteten Rowboat-App auf die Namen mit Kennung.

    python -m publishing.bubble_sync.umzug                 # Trockenlauf (Standard): nur anzeigen
    VIBEMIND_UMZUG_JA=1 python -m publishing.bubble_sync.umzug --ausfuehren

Liest im Kern alle Ordner ``knowledge/Projects/VibeMind - *`` und ordnet sie ueber ``idea_id`` im
Frontmatter ihrer ``_overview.md`` den lebenden Bubbles (public.ideas, ueber psql wie Worker A) zu:

- lebende Bubble: Ordner auf ``darstellung.ordner_name()`` umbenennen, Karten-Dateien auf
  ``karten_datei()`` (Zuordnung ueber ``canvas_node_id``), danach einmal neu darstellen - das ist
  derselbe Abgleich wie bei Worker A (``worker_db_to_fs._bubble_im_kern``).
- Waise (Kennung, aber keine lebende Bubble): ganzer Ordner in den Rowboat-Papierkorb.
- Ordner ohne ``idea_id`` oder mit unlesbarer Kennung (kaputte Datei, Lesefehler des Kerns, Wert
  ohne Kennungsform), Ordner ``VibeMind - TODO ...`` und alle anderen Ordner unter Projects:
  nie anfassen. Mehrere Ordner derselben Bubble: nur einer wird umgezogen, die anderen bleiben.

Sicherungen: Trockenlauf ist Standard; ``--ausfuehren`` tut nur mit ``VIBEMIND_UMZUG_JA=1``
etwas; mehr als ``GRENZE_PAPIERKORB`` Waisen -> Abbruch ohne jede Aenderung; keine lebenden
Bubbles gelesen -> Abbruch. Worker A sollte waehrenddessen aus sein (beide schreiben dieselben
Ordner).
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from collections import Counter
from dataclasses import dataclass
from typing import Callable

from . import _db
from . import darstellung as dar
from . import rowboat_kern as rk
from . import worker_db_to_fs as wa

GRENZE_PAPIERKORB = 30
BESTAETIGUNG_ENV = "VIBEMIND_UMZUG_JA"
# Form einer Bubble-Kennung (UUID); nur damit darf ein Ordner als Waise in den Papierkorb.
_KENNUNG = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")

UMBENENNEN, NEU, PAPIERKORB, UNBERUEHRT = "umbenennen", "neu darstellen", "Papierkorb", "unberuehrt"


@dataclass
class Schritt:
    ordner: str                      # Name unter knowledge/Projects
    aktion: str
    grund: str
    bubble_id: str | None = None
    ziel: str | None = None          # neuer Ordnername bei "umbenennen"


def lebende_bubbles(container: str | None) -> dict[str, dict]:
    """Kennung -> {id, title} aller Zeilen in public.ideas."""
    zeilen = _db.query_via_docker("SELECT id, title FROM public.ideas", container=container)
    return {str(z["id"]): z for z in zeilen if z.get("id")}


def planen(kern: rk.RowboatKern, lebende: dict[str, dict]) -> list[Schritt]:
    """Je Ordner unter knowledge/Projects ein Schritt; nichts wird geaendert."""
    namen = sorted(e["name"] for e in kern.liste(wa.PROJEKTE) if e["kind"] == "dir")
    plan: list[Schritt] = []
    for name in namen:
        if not name.startswith(wa.PRAEFIX):
            plan.append(Schritt(name, UNBERUEHRT, "kein VibeMind-Ordner"))
            continue
        if name.startswith(wa.GESCHUETZT):
            plan.append(Schritt(name, UNBERUEHRT, "TODO-Ordner, geschuetzt"))
            continue
        if not wa._sicher(f"{wa.PROJEKTE}/{name}/{wa.UEBERSICHT}"):
            plan.append(Schritt(name, UNBERUEHRT, "Name nicht sicher ansprechbar (z. B. '..')"))
            continue
        try:
            gelesen = kern.lesen(f"{wa.PROJEKTE}/{name}/{wa.UEBERSICHT}")
            fm = dar.frontmatter_lesen(gelesen[0]) if gelesen else None
        except (rk.KernFehler, ValueError) as exc:      # nur dieser Ordner, der Umzug laeuft weiter
            if wa._ganzer_kern(exc):                     # Netz/Schluessel: ganzer Plan bricht ab
                raise
            plan.append(Schritt(name, UNBERUEHRT, f"Kennung nicht lesbar ({type(exc).__name__})"))
            continue
        idee = fm.get("idea_id") if fm else None
        if not isinstance(idee, str) or not idee:
            grund = "ohne _overview.md" if gelesen is None else "ohne idea_id"
            plan.append(Schritt(name, UNBERUEHRT, grund))
        elif idee in lebende:
            soll = dar.ordner_name(lebende[idee])
            if soll == name:
                plan.append(Schritt(name, NEU, "lebende Bubble, Name passt", idee))
            else:
                plan.append(Schritt(name, UMBENENNEN, "lebende Bubble", idee, soll))
        elif not _KENNUNG.fullmatch(idee):
            # Keine Kennungsform (z. B. ungueltige Escape-Folge, woertlich gelesen): das ist kein
            # Beleg fuer eine Waise - nie in den Papierkorb.
            plan.append(Schritt(name, UNBERUEHRT, "Kennung nicht lesbar (keine Kennungsform)"))
        else:
            plan.append(Schritt(name, PAPIERKORB,
                                f"Waise: Bubble ~{dar.kurzkennung(idee)} nicht in der DB", idee))

    # Mehrere Ordner derselben Bubble: der mit passendem Namen (sonst der erste) zieht um.
    nach_bubble: dict[str, list[Schritt]] = {}
    for s in plan:
        if s.aktion in (UMBENENNEN, NEU):
            nach_bubble.setdefault(s.bubble_id or "", []).append(s)
    for gruppe in nach_bubble.values():
        if len(gruppe) < 2:
            continue
        haupt = next((s for s in gruppe if s.aktion == NEU), gruppe[0])
        for s in gruppe:
            if s is not haupt:
                s.aktion, s.ziel = UNBERUEHRT, None
                s.grund = f"Doppel: {haupt.ordner} gehoert auch zu dieser Bubble"
    # Ziel schon von einem fremden Ordner belegt -> nicht umbenennen.
    belegt = set(namen)
    for s in plan:
        if s.aktion == UMBENENNEN and s.ziel in belegt:
            s.aktion, s.grund = UNBERUEHRT, f"Ziel {s.ziel} gibt es schon"
            s.ziel = None
    return plan


def zeile(s: Schritt) -> str:
    wohin = f"  ->  {s.ziel}" if s.ziel else ""
    return f"{s.aktion:<15} {s.ordner}{wohin}   ({s.grund})"


def zusammenfassung(plan: list[Schritt]) -> str:
    z = Counter(s.aktion for s in plan)
    return (f"Zusammen: {len(plan)} Ordner - {z[UMBENENNEN]} umbenennen, {z[NEU]} neu darstellen, "
            f"{z[PAPIERKORB]} Papierkorb, {z[UNBERUEHRT]} unberuehrt")


def ausfuehren(kern: rk.RowboatKern, plan: list[Schritt], container: str | None,
               ausgabe: Callable[[str], None] = print) -> Counter:
    """Den Plan im Kern umsetzen; ein Fehler haelt nur seinen Ordner auf."""
    karte = wa._Ordnerkarte(kern)
    ergebnis: Counter = Counter()
    for s in plan:
        if s.aktion == UNBERUEHRT:
            continue
        if wa._shutdown:
            ausgabe("Abbruch auf Wunsch - Rest bleibt unveraendert")
            break
        try:
            if s.aktion == PAPIERKORB:
                kern.in_papierkorb(f"{wa.PROJEKTE}/{s.ordner}")
                karte.entfernt(s.ordner)
                ausgabe(f"erledigt  Papierkorb {s.ordner}")
            else:
                daten = wa._bubble_daten(s.bubble_id or "", container)
                if daten is None:
                    ausgabe(f"uebersprungen {s.ordner}: Bubble inzwischen nicht mehr in der DB")
                    ergebnis["uebersprungen"] += 1
                    continue
                zahlen = wa._bubble_im_kern(kern, s.bubble_id or "", daten, karte, trocken=False,
                                            ordner=[s.ordner])
                kurz = ", ".join(f"{k} {v}" for k, v in sorted(zahlen.items()) if v) or "nichts zu tun"
                ausgabe(f"erledigt  {s.aktion} {s.ordner}: {kurz}")
            ergebnis[s.aktion] += 1
        except Exception as exc:  # noqa: BLE001
            ausgabe(f"FEHLER    {s.ordner}: {wa._fehler_kurz(exc)}")      # nie der Text der Ausnahme
            ergebnis["fehler"] += 1
    return ergebnis


def main(argv: list[str] | None = None, *, kern: rk.RowboatKern | None = None,
         lebende: dict[str, dict] | None = None, container: str | None = None,
         ausgabe: Callable[[str], None] = print) -> int:
    p = argparse.ArgumentParser(description="Bestand im Rowboat-Kern auf Namen mit Kennung umziehen")
    p.add_argument("--ausfuehren", action="store_true",
                   help=f"wirklich aendern (zusaetzlich {BESTAETIGUNG_ENV}=1 noetig)")
    args = p.parse_args(argv)

    try:
        kern = kern or rk.RowboatKern.aus_fern_datei()
    except rk.KernFehler as exc:
        ausgabe(f"Abbruch: Kern nicht nutzbar ({wa._fehler_kurz(exc)})")
        return 2
    if lebende is None:
        container = container or _db.find_supabase_container()
        lebende = lebende_bubbles(container)
    if not lebende:
        ausgabe("Abbruch: keine lebenden Bubbles gelesen - es wird nichts angefasst")
        return 2

    ausgabe(f"Kern {kern.anzeige}, {len(lebende)} lebende Bubbles")
    plan = planen(kern, lebende)
    for s in plan:
        ausgabe(zeile(s))
    ausgabe(zusammenfassung(plan))

    waisen = sum(1 for s in plan if s.aktion == PAPIERKORB)
    if waisen > GRENZE_PAPIERKORB:
        ausgabe(f"Abbruch: {waisen} Ordner sollen in den Papierkorb, erlaubt sind hoechstens "
                f"{GRENZE_PAPIERKORB} - nichts geaendert")
        return 3
    if not args.ausfuehren:
        ausgabe(f"Trockenlauf - nichts geaendert. Ausfuehren: --ausfuehren mit {BESTAETIGUNG_ENV}=1")
        return 0
    if os.environ.get(BESTAETIGUNG_ENV) != "1":
        ausgabe(f"--ausfuehren ohne {BESTAETIGUNG_ENV}=1 - nichts geaendert")
        return 4

    ergebnis = ausfuehren(kern, plan, container, ausgabe)
    ausgabe("Ergebnis: " + (", ".join(f"{k} {v}" for k, v in sorted(ergebnis.items())) or "nichts"))
    return 1 if ergebnis["fehler"] else 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    sys.exit(main())
