# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Workspace presentation only: two independently selected chart documents."""
from dataclasses import dataclass, field

# What a synastry shows beside itself when both panes hold the same tab
# (options.side_by_side_relationship_counterpart).
SIDE_BY_SIDE_RELATIONSHIP_COUNTERPARTS = ("composite", "inverted", "mundo")


def side_by_side_relationship_counterpart(opts) -> str:
    value = getattr(opts, "side_by_side_relationship_counterpart", "composite")
    return value if value in SIDE_BY_SIDE_RELATIONSHIP_COUNTERPARTS else "composite"


@dataclass
class RelationshipView:
    mode: str
    center_index: int = 0
    single: bool = False


@dataclass
class SideBySideView:
    enabled: bool = False
    left: str | None = None
    right: str | None = None
    active_side: str = "left"
    revision: int = 0
    aspect_primary: str | None = None
    aspect_outer: str | None = None
    # Branch ring membership stays shared; isolating one tab is pane-local.
    single_chart_views: dict[str, bool] = field(default_factory=dict)
    # One-shot destination for the next incoming document (exact opens that
    # replace the pane which supplied the moving source).
    incoming_side: str | None = None
    # Charts the right pane showed, newest last: a closed subchart gives way
    # to the previous subchart of the same radix.
    history: dict[str, list[str]] = field(default_factory=lambda: {"left": [], "right": []})
    # Pane just filled with the other pane's chart. The service gives it the
    # counterpart view (ascensional beside zodiacal, or the other relationship
    # mode), so the panes never show the same view twice.
    counterpart_side: str | None = None
    # Each open chart's radix (topmost chart ancestor); a radix maps to itself.
    roots: dict[str, str] = field(default_factory=dict)
    # Synastry and composite tabs: each opens as its own pair of modes.
    relationships: set[str] = field(default_factory=set)

    coordinate_modes: dict[str, tuple[str, str]] = field(default_factory=dict)
    scenes: dict[str, tuple[str, dict]] = field(default_factory=dict)
    relationship_views: dict[tuple[str, str], RelationshipView] = field(default_factory=dict)

    def side_for(self, document_id: str, side: str | None = None) -> str | None:
        if not self.contains(document_id):
            return None
        if side is not None:
            if side not in ("left", "right") or getattr(self, side) != document_id:
                raise ValueError("invalid side-by-side presentation target")
            return side
        return self.active_side if getattr(self, self.active_side) == document_id else ("left" if self.left == document_id else "right")

    def coordinate_mode(self, side: str, document_id: str, fallback: str) -> str:
        value = self.coordinate_modes.get(side)
        return value[1] if value and value[0] == document_id else fallback

    def _root(self, document_id: str) -> str:
        return self.roots.get(document_id, document_id)

    def _subchart_for(self, root: str, eligible: list[str]) -> str | None:
        """The radix's subchart for the right pane: the one shown, then the
        most recently shown, then its newest open subchart."""
        candidates = [self.right] + list(reversed(self.history["right"])) + list(reversed(eligible))
        return next((doc for doc in candidates if doc and doc != root and self._root(doc) == root), None)

    def _place(self, document_id: str, eligible: list[str]) -> None:
        """The radix always on the left, its subchart on the right. A radix
        without an open subchart shows beside itself in the counterpart view."""
        root = self._root(document_id)
        if document_id in self.relationships:
            # A relationship tab beside its counterpart mode (synastry and
            # composite), as when side by side opens on it.
            self.left = self.right = document_id
            self.counterpart_side, self.active_side = "right", "left"
        elif document_id == root:
            subchart = self._subchart_for(root, eligible)
            self.left, self.right = root, subchart or root
            if subchart is None:
                self.counterpart_side = "right"
            self.active_side = "left"
        else:
            self.left, self.right = root, document_id
            self.active_side = "right"

    def _holds_placeholder(self) -> bool:
        return self.left is not None and self.left == self.right and self.left not in self.relationships

    def _remember(self) -> None:
        for side in ("left", "right"):
            doc = getattr(self, side)
            if doc is not None:
                stack = [item for item in self.history[side] if item != doc]
                self.history[side] = (stack + [doc])[-16:]

    def reconcile(self, eligible: list[str], active: str | None, *, activate: bool = False) -> None:
        before = (self.left, self.right)
        focused_was_empty = getattr(self, self.active_side) is None
        self.single_chart_views = {doc: single for doc, single in self.single_chart_views.items() if doc in eligible}
        self.relationship_views = {key: value for key, value in self.relationship_views.items() if key[1] in eligible}
        self.history = {side: [doc for doc in stack if doc in eligible] for side, stack in self.history.items()}
        vacated = any(getattr(self, side) is not None and getattr(self, side) not in eligible for side in ("left", "right"))
        for side in ("left", "right"):
            if getattr(self, side) not in eligible:
                setattr(self, side, None)
        if self.enabled and active in eligible:
            if focused_was_empty and active in (self.left, self.right):
                # A refresh still carries the previous document while an empty
                # pane has focus. Only an explicit open/activation fills it,
                # with the other pane's chart in its counterpart view.
                if activate:
                    setattr(self, self.active_side, active)
                    self.counterpart_side = self.active_side
            elif active == getattr(self, self.active_side):
                pass
            elif active == self.left:
                self.active_side = "left"
            elif active == self.right:
                self.active_side = "right"
            elif self.incoming_side in ("left", "right"):
                target, self.incoming_side = self.incoming_side, None
                setattr(self, target, active)
                self.active_side = target
            elif self._holds_placeholder() and active == self._root(active) and active not in self.relationships:
                # The counterpart view only fills an otherwise empty pane:
                # the next radix takes its place beside the one on the left.
                self.right, self.active_side = active, "right"
            else:
                self._place(active, eligible)
        if self.enabled:
            # A closed chart's pane refills around the chart that is left:
            # its radix on the left, its previous subchart (or counterpart
            # view) on the right. Empty only when no chart is open.
            survivor = self.left or self.right
            if vacated and survivor is not None and None in (self.left, self.right):
                self._place(survivor, eligible)
            self._remember()
        if before != (self.left, self.right):
            self.revision += 1

    def set_enabled(self, enabled: bool, eligible: list[str], active: str | None) -> None:
        self.enabled = enabled
        self.reconcile(eligible, active)
        if enabled and active in eligible and None in (self.left, self.right):
            self._place(active, eligible)
        self.revision += 1

    def select(self, side: str, document_id: str, eligible: list[str]) -> None:
        if side not in ("left", "right") or document_id not in eligible:
            raise ValueError("invalid side-by-side chart selection")
        if getattr(self, side) != document_id:
            setattr(self, side, document_id)
            self.revision += 1
        self.active_side = side
        self._remember()

    def focus(self, side: str) -> str | None:
        if side not in ("left", "right"):
            raise ValueError("invalid side-by-side focus")
        self.active_side = side
        return getattr(self, side)

    def contains(self, document_id: str | None) -> bool:
        return self.enabled and bool(document_id) and document_id in (self.left, self.right)

    def payload(self) -> dict:
        return {
            "enabled": self.enabled,
            "leftDocumentId": self.left,
            "rightDocumentId": self.right,
            "activeSide": self.active_side,
            "revision": self.revision,
        }
