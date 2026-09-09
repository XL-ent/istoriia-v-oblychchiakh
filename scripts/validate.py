"""
Механічний захист від вигадування фактів.

Правило: якщо мічене поле ЗАПОВНЕНЕ (є value або display), воно
ЗОБОВ'ЯЗАНЕ мати confidence (green/yellow/red) і непорожній sources[].
Якщо поле порожнє — це нормально, воно просто пропускається
(порожнє поле краще за вигаданий факт).

Використання:
    python validate.py drafts/person_hrushevskyi.json
    (або імпортувати validate_draft() з merge.py)

Код виходу: 0 — валідно, 1 — знайдено помилки (список друкується в stdout).
"""

from __future__ import annotations

import json
import sys

from schema import (
    CONTENT_FIELD_PATHS,
    is_labeled_field,
    is_field_filled,
    VALID_CONFIDENCE,
    VALID_PRECISION,
)


def _detect_kind(draft: dict) -> str:
    meta = draft.get("_meta") or {}
    kind = meta.get("kind")
    if kind in CONTENT_FIELD_PATHS:
        return kind
    # запасний варіант, якщо _meta відсутня
    if "from" in draft and "to" in draft and "type" in draft:
        return "edge"
    if "author_id" in draft:
        return "work"
    if "parent_epoch" in draft:
        return "epoch"
    return "person"


def _walk_paths(draft: dict, path: tuple, prefix: str, errors: list[str]):
    """Проходить draft за path (де '*' означає "кожен елемент списку")
    і перевіряє знайдені мічені поля."""
    node = draft
    _walk(node, list(path), prefix, errors)


def _walk(node, remaining: list, prefix: str, errors: list[str]):
    if not remaining:
        _check_field(node, prefix, errors)
        return
    key = remaining[0]
    rest = remaining[1:]
    if key == "*":
        if not isinstance(node, list):
            return
        for i, item in enumerate(node):
            _walk(item, rest, f"{prefix}[{i}]", errors)
    else:
        if not isinstance(node, dict) or key not in node:
            return
        _walk(node[key], rest, f"{prefix}.{key}" if prefix else key, errors)


def _check_field(field, path: str, errors: list[str]):
    if field is None:
        return
    if not is_labeled_field(field):
        errors.append(f"{path}: очікувалось мічене поле (value/display/precision/confidence/sources)")
        return
    if not is_field_filled(field):
        return  # порожнє поле - ок
    confidence = field.get("confidence")
    sources = field.get("sources") or []
    precision = field.get("precision")
    if confidence not in VALID_CONFIDENCE:
        errors.append(f"{path}: заповнене поле без валідного confidence ({confidence!r})")
    if not sources:
        errors.append(f"{path}: заповнене поле без sources[] — можливе вигадування факту")
    if precision is not None and precision not in VALID_PRECISION:
        errors.append(f"{path}: невалідний precision ({precision!r})")


def validate_draft(draft: dict) -> list[str]:
    """Повертає список помилок (порожній список = валідно)."""
    errors: list[str] = []
    kind = _detect_kind(draft)
    for path in CONTENT_FIELD_PATHS.get(kind, []):
        _walk_paths(draft, path, "", errors)

    # структурні мінімуми (не факти, а обов'язкові ідентифікатори)
    if kind == "person":
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")
    elif kind == "edge":
        if not draft.get("from"):
            errors.append("from: обов'язковий")
        if not draft.get("to"):
            errors.append("to: обов'язковий")
        if not draft.get("type"):
            errors.append("type: обов'язковий")
    elif kind == "epoch":
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")
    elif kind == "work":
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")

    return errors


def main():
    if len(sys.argv) != 2:
        print("Використання: python validate.py <шлях_до_чернетки.json>")
        sys.exit(2)
    path = sys.argv[1]
    with open(path, encoding="utf-8") as f:
        draft = json.load(f)
    errors = validate_draft(draft)
    if errors:
        print(f"НЕВАЛІДНО ({len(errors)} помилок):")
        for e in errors:
            print(f"  - {e}")
        sys.exit(1)
    print("OK: чернетка валідна.")
    sys.exit(0)


if __name__ == "__main__":
    main()
