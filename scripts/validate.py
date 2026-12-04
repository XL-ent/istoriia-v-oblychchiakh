"""
Механічний захист від вигадування фактів.

Правило: якщо мічене поле ЗАПОВНЕНЕ (є value або display), воно
ЗОБОВ'ЯЗАНЕ мати confidence (green/yellow/red) і непорожній sources[].
Якщо поле порожнє — це нормально, воно просто пропускається
(порожнє поле краще за вигаданий факт).

Додатково перевіряються посилання: чи існують згадані id людей, джерел
і доменів у /data (для подій — обов'язково, бо вплив без людини не має сенсу).

Використання:
    python validate.py drafts/person_hrushevskyi.json   # одна чернетка
    python validate.py --data                           # усі файли в /data
    (або імпортувати validate_draft() з merge.py)

Код виходу: 0 — валідно, 1 — знайдено помилки (список друкується в stdout).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from schema import (
    CONTENT_FIELD_PATHS,
    is_labeled_field,
    is_field_filled,
    VALID_CONFIDENCE,
    VALID_IMPACT_KINDS,
    VALID_PRECISION,
)

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DATA_FILES = {
    "person": "persons.json",
    "edge": "edges.json",
    "epoch": "epochs.json",
    "work": "works.json",
    "event": "events.json",
    "group": "groups.json",
}


def _load(name: str) -> list:
    path = DATA_DIR / name
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load_refs() -> dict:
    """Множини існуючих id для перевірки посилань."""
    return {
        "persons": {p.get("id") for p in _load("persons.json")},
        "sources": {s.get("id") for s in _load("sources.json")},
        "domains": {d.get("id") for d in _load("domains.json")},
        "events": {e.get("id") for e in _load("events.json")},
    }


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
    if "impacts" in draft:
        return "event"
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


def _collect_field_sources(node, out: list):
    if isinstance(node, dict):
        if is_labeled_field(node):
            out.extend(node.get("sources") or [])
            return
        for v in node.values():
            _collect_field_sources(v, out)
    elif isinstance(node, list):
        for item in node:
            _collect_field_sources(item, out)


def check_references(draft: dict, kind: str, refs: dict) -> list[str]:
    """Чи існують у /data усі id, на які посилається запис."""
    errors: list[str] = []
    srcs: list = []
    _collect_field_sources(draft, srcs)
    for s in sorted(set(srcs)):
        if s not in refs["sources"]:
            errors.append(f"sources: джерела {s!r} немає в sources.json")
    if kind == "person":
        pd = draft.get("primary_domain")
        if pd and pd not in refs["domains"]:
            errors.append(f"primary_domain: домену {pd!r} немає в domains.json")
        for key in ("inspirations", "seen_by"):
            for i, it in enumerate(draft.get(key) or []):
                pid = (it or {}).get("person")
                if pid and pid not in refs["persons"]:
                    errors.append(f"{key}[{i}].person: людини {pid!r} немає в persons.json")
    if kind == "edge":
        for end in ("from", "to"):
            if draft.get(end) and draft[end] not in refs["persons"]:
                errors.append(f"{end}: людини {draft[end]!r} немає в persons.json")
    if kind == "work":
        for ev in draft.get("events") or []:
            if ev not in refs.get("events", set()):
                errors.append(f"events: події {ev!r} немає в events.json")
        for i, a in enumerate(draft.get("authors") or []):
            if a.get("person") not in refs["persons"]:
                errors.append(f"authors[{i}].person: людини {a.get('person')!r} немає в persons.json")
        for i, m in enumerate(draft.get("mentions") or []):
            if m.get("person") not in refs["persons"]:
                errors.append(f"mentions[{i}].person: людини {m.get('person')!r} немає в persons.json")
    if kind == "group":
        for d in draft.get("domains") or []:
            if d not in refs["domains"]:
                errors.append(f"domains: домену {d!r} немає в domains.json")
        for i, m in enumerate(draft.get("members") or []):
            if m.get("person") not in refs["persons"]:
                errors.append(f"members[{i}].person: людини {m.get('person')!r} немає в persons.json")
        for ev in draft.get("events") or []:
            if ev not in refs.get("events", set()):
                errors.append(f"events: події {ev!r} немає в events.json")
    if kind == "event":
        for d in draft.get("domains") or []:
            if d not in refs["domains"]:
                errors.append(f"domains: домену {d!r} немає в domains.json")
        for i, imp in enumerate(draft.get("impacts") or []):
            if imp.get("person") not in refs["persons"]:
                errors.append(f"impacts[{i}].person: людини {imp.get('person')!r} немає в persons.json")
    return errors


def validate_draft(draft: dict, kind: str | None = None, refs: dict | None = None) -> list[str]:
    """Повертає список помилок (порожній список = валідно).
    kind — явно задати тип (для записів у /data, де _meta вже немає)."""
    errors: list[str] = []
    kind = kind or _detect_kind(draft)
    for path in CONTENT_FIELD_PATHS.get(kind, []):
        _walk_paths(draft, path, "", errors)

    # структурні мінімуми (не факти, а обов'язкові ідентифікатори)
    if kind == "person":
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")
        facts = draft.get("facts", [])
        if not isinstance(facts, list):
            errors.append("facts: має бути списком")
            facts = []
        for i, f in enumerate(facts):
            if not isinstance(f, dict) or not is_field_filled(f.get("when") or {}) or not is_field_filled(f.get("text") or {}):
                errors.append(f"facts[{i}]: факт потребує заповнених when і text")
    elif kind == "edge":
        if not draft.get("from"):
            errors.append("from: обов'язковий")
        if not draft.get("to"):
            errors.append("to: обов'язковий")
        if not draft.get("type"):
            errors.append("type: обов'язковий")
    elif kind == "group":
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")
        if not draft.get("members"):
            errors.append("members: потрібен хоча б один учасник")
    elif kind == "epoch":
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")
    elif kind == "work":
        for i, ln in enumerate(draft.get("links") or []):
            url = (ln or {}).get("url") or ""
            if not url.startswith("https://") or not (ln or {}).get("label"):
                errors.append(f"links[{i}]: потрібні label і url з https://")
            host = url.split("/")[2].lower() if url.count("/") >= 2 else ""
            if host.endswith(".ru") or host.endswith(".su"):
                errors.append(f"links[{i}]: російські ресурси заборонені ({host})")
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")
        if not draft.get("authors"):
            errors.append("authors: потрібен хоча б один автор")
    elif kind == "event":
        if not draft.get("id"):
            errors.append("id: обов'язковий (slug)")
        if not draft.get("domains"):
            errors.append("domains: потрібен хоча б один домен")
        impacts = draft.get("impacts")
        if not isinstance(impacts, list):
            errors.append("impacts: має бути списком")
            impacts = []
        for i, imp in enumerate(impacts):
            if not imp.get("person"):
                errors.append(f"impacts[{i}].person: обов'язковий")
            if imp.get("kind") not in VALID_IMPACT_KINDS:
                errors.append(f"impacts[{i}].kind: має бути одним із {sorted(VALID_IMPACT_KINDS)} (зараз {imp.get('kind')!r})")
            if not is_field_filled(imp.get("description") or {}):
                errors.append(f"impacts[{i}].description: вплив без опису — немає факту")

    errors.extend(check_references(draft, kind, refs or load_refs()))
    return errors


def validate_data_dir() -> int:
    """Перевіряє всі записи в /data. Повертає кількість помилок."""
    refs = load_refs()
    total = 0
    for kind, name in DATA_FILES.items():
        items = _load(name)
        ids = set()
        for n, item in enumerate(items):
            key = item.get("id") or f"{item.get('from')}->{item.get('to')}:{item.get('type')}"
            if item.get("id"):
                if item["id"] in ids:
                    print(f"{name}: дубль id {item['id']!r}")
                    total += 1
                ids.add(item["id"])
            for e in validate_draft(item, kind, refs):
                print(f"{name} [{key}]: {e}")
                total += 1
        print(f"{name}: {len(items)} записів перевірено")
    return total


def main():
    if len(sys.argv) != 2:
        print("Використання: python validate.py <шлях_до_чернетки.json> | --data")
        sys.exit(2)
    if sys.argv[1] == "--data":
        n = validate_data_dir()
        print("OK: усі дані валідні." if n == 0 else f"НЕВАЛІДНО: {n} помилок.")
        sys.exit(0 if n == 0 else 1)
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
