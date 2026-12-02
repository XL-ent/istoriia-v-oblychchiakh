"""
Переносить чернетку з /drafts у /data.

Порядок дій (суворо в такій послідовності):
    1. Завантажити чернетку, визначити тип (person/edge/epoch/work/event).
    2. validate.py — якщо є помилки, СТОП, нічого не чіпати.
    3. Бекап поточного /data у /data/.backups/<timestamp>/.
    4. git commit поточного стану /data (якщо є що комітити) —
       контрольна точка "до мерджу".
    5. Обчислити агрегований confidence і зведений sources[].
    6. Додати запис у відповідний data/*.json (помилка, якщо id вже існує).
    7. git commit "merge: <id>".
    8. Перемістити відпрацьовану чернетку в drafts/.merged/.

Використання:
    python merge.py drafts/person_mykhailo-hrushevskyi.json
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from schema import CONTENT_FIELD_PATHS, is_field_filled
from validate import validate_draft
from aggregate_confidence import aggregate, collect_sources

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
BACKUPS_DIR = DATA_DIR / ".backups"
DRAFTS_MERGED_DIR = ROOT / "drafts" / ".merged"

TARGET_FILE = {
    "person": "persons.json",
    "edge": "edges.json",
    "epoch": "epochs.json",
    "work": "works.json",
    "event": "events.json",
}


def _detect_kind(draft: dict) -> str:
    meta = draft.get("_meta") or {}
    kind = meta.get("kind")
    if kind in TARGET_FILE:
        return kind
    if "from" in draft and "to" in draft and "type" in draft:
        return "edge"
    if "author_id" in draft:
        return "work"
    if "parent_epoch" in draft:
        return "epoch"
    if "impacts" in draft:
        return "event"
    return "person"


def _run_git(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)


def _git_commit_if_dirty(message: str):
    status = _run_git(["status", "--porcelain", "--", "data"])
    if status.stdout.strip():
        _run_git(["add", "data"])
        commit = _run_git(["commit", "-m", message])
        if commit.returncode != 0:
            print(f"git commit попередження: {commit.stderr.strip()}")
        else:
            print(f"git commit: {message}")
    else:
        print("git: немає змін у /data для коміту на цьому кроці.")


def _backup_data():
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest = BACKUPS_DIR / timestamp
    dest.mkdir(parents=True, exist_ok=True)
    for name in TARGET_FILE.values():
        src = DATA_DIR / name
        if src.exists():
            shutil.copy2(src, dest / name)
    print(f"Бекап /data: {dest}")
    return dest


def _load_json_array(path: Path) -> list:
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _save_json_array(path: Path, data: list):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def _entity_key(kind: str, entity: dict):
    if kind == "edge":
        return (entity.get("from"), entity.get("to"), entity.get("type"))
    return entity.get("id")


MIN_CONTENT_FIELD = {
    "person": "name",
    "epoch": "name",
    "work": "title",
    "event": "name",
}


def _check_minimally_filled(kind: str, draft: dict) -> list[str]:
    """Порожній каркас (усі поля null) не повинен потрапляти в /data —
    інакше на графі з'явиться вузол без жодного факту."""
    errors: list[str] = []
    if kind == "edge":
        if not is_field_filled(draft.get("description") or {}):
            errors.append("description: зв'язок без опису — немає що мерджити (заповніть під час дослідження)")
        return errors
    field_name = MIN_CONTENT_FIELD.get(kind)
    if field_name and not is_field_filled(draft.get(field_name) or {}):
        errors.append(f"{field_name}: порожнє — це незаповнена чернетка, а не факт для {kind}")
    return errors


def merge(draft_path: Path) -> int:
    if not draft_path.exists():
        print(f"Файл не знайдено: {draft_path}")
        return 1

    with open(draft_path, encoding="utf-8") as f:
        draft = json.load(f)

    kind = _detect_kind(draft)
    if kind not in TARGET_FILE:
        print(f"Невідомий тип сутності: {kind}")
        return 1

    # 2. валідація
    errors = validate_draft(draft)
    if errors:
        print(f"МЕРДЖ ЗУПИНЕНО — чернетка невалідна ({len(errors)} помилок):")
        for e in errors:
            print(f"  - {e}")
        return 1

    fill_errors = _check_minimally_filled(kind, draft)
    if fill_errors:
        print("МЕРДЖ ЗУПИНЕНО — чернетка порожня або недостатньо заповнена:")
        for e in fill_errors:
            print(f"  - {e}")
        return 1

    key = _entity_key(kind, draft)

    target_path = DATA_DIR / TARGET_FILE[kind]
    existing = _load_json_array(target_path)
    for item in existing:
        if _entity_key(kind, item) == key:
            print(f"МЕРДЖ ЗУПИНЕНО — запис з ключем {key!r} вже існує в {target_path.name}")
            return 1

    # 3. бекап файлів
    _backup_data()

    # 4. контрольна точка git ДО мерджу
    _git_commit_if_dirty(f"backup before merge: {key}")

    # 5. агрегація
    draft["confidence"] = aggregate(draft)
    draft["sources"] = collect_sources(draft)
    draft["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    draft.pop("_meta", None)

    # 6. запис у /data
    existing.append(draft)
    _save_json_array(target_path, existing)
    print(f"Додано в {target_path.name}: {key}")

    # 7. git commit мерджу
    _git_commit_if_dirty(f"merge: {key}")

    # 8. чернетку — в архів
    DRAFTS_MERGED_DIR.mkdir(parents=True, exist_ok=True)
    shutil.move(str(draft_path), DRAFTS_MERGED_DIR / draft_path.name)
    print(f"Чернетку переміщено в {DRAFTS_MERGED_DIR}")

    return 0


def main():
    if len(sys.argv) != 2:
        print("Використання: python merge.py <шлях_до_чернетки.json>")
        sys.exit(2)
    sys.exit(merge(Path(sys.argv[1])))


if __name__ == "__main__":
    main()
