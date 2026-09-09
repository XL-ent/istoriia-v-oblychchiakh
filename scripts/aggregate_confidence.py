"""
Обчислює агрегований confidence сутності (Person/Edge/Epoch/Work) на основі
confidence усіх заповнених міченних полів усередині неї.

Правило агрегації (найгірший колір перемагає):
    є хоч одне red    -> red
    інакше є yellow   -> yellow
    інакше є green    -> green
    немає жодного заповненого міченого поля -> None (немає даних)
"""

from __future__ import annotations

from schema import is_labeled_field, is_field_filled

_PRIORITY = {"red": 3, "yellow": 2, "green": 1}


def _collect_confidences(node) -> list[str]:
    found = []
    if isinstance(node, dict):
        if is_labeled_field(node):
            if is_field_filled(node) and node.get("confidence") in _PRIORITY:
                found.append(node["confidence"])
            return found
        for v in node.values():
            found.extend(_collect_confidences(v))
    elif isinstance(node, list):
        for item in node:
            found.extend(_collect_confidences(item))
    return found


def aggregate(entity: dict) -> str | None:
    confidences = _collect_confidences(entity)
    if not confidences:
        return None
    return max(confidences, key=lambda c: _PRIORITY[c])


def collect_sources(entity: dict) -> list[str]:
    """Зведений (унікальний, впорядкований) список source id по всіх полях."""
    sources: list[str] = []

    def walk(node):
        if isinstance(node, dict):
            if is_labeled_field(node):
                for s in node.get("sources", []) or []:
                    if s not in sources:
                        sources.append(s)
                return
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(entity)
    return sources
