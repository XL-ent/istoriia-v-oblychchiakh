"""
Генерує ПОРОЖНІЙ каркас чернетки Event (події) за схемою.
Без пошуку, без інтерактивного вводу.

Домени й люди, на яких вплинула подія, — структурні посилання на існуючі id;
їх можна задати одразу. Опис впливу (що саме змінилось) заповнюється під час
дослідження і, як усі факти, потребує sources + confidence.

Використання:
    python new_event.py <event_id> <domain_id>[,<domain_id>...] [<person_id>:<життя|статус|творчість> ...]

Приклад:
    python new_event.py valuev-circular-1863 culture,politics olena-pchilka:творчість

Результат: drafts/event_<event_id>.json
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from schema import event_template, impact_template, VALID_IMPACT_KINDS

DRAFTS_DIR = Path(__file__).resolve().parent.parent / "drafts"


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    event_id, domains, *impacts = sys.argv[1:]

    draft = event_template(event_id)
    draft["domains"] = [d for d in domains.split(",") if d]
    for spec in impacts:
        person, _, kind = spec.partition(":")
        if kind not in VALID_IMPACT_KINDS:
            print(f"Невідомий тип впливу {kind!r} у {spec!r}; можливі: {sorted(VALID_IMPACT_KINDS)}")
            sys.exit(2)
        draft["impacts"].append(impact_template(person, kind))

    DRAFTS_DIR.mkdir(parents=True, exist_ok=True)
    out_path = DRAFTS_DIR / f"event_{event_id}.json"
    if out_path.exists():
        print(f"Чернетка вже існує: {out_path}")
        sys.exit(1)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(draft, f, ensure_ascii=False, indent=2)
    print(f"Створено порожню чернетку: {out_path}")
    print("Наступний крок: дослідження джерел, заповнення name/from/summary і impacts[].description.")


if __name__ == "__main__":
    main()
