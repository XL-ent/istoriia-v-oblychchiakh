"""
Генерує ПОРОЖНІЙ каркас чернетки Edge (зв'язку) за схемою.
Без пошуку, без інтерактивного вводу.

from/to/type/directed — це структурні поля (посилання на існуючі id
та відкритий тип зв'язку), тому їх можна і потрібно задати одразу через
аргументи командного рядка; вони НЕ потребують sources, бо не є
інтерпретаційним фактом самі по собі (сам факт зв'язку описується і
підтверджується в description).

Використання:
    python new_edge.py <from_id> <to_id> <type> [--undirected]

Приклад:
    python new_edge.py mykhailo-hrushevskyi ivan-franko сучасники --undirected

Результат: drafts/edge_<from_id>__<to_id>.json
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from schema import edge_template

DRAFTS_DIR = Path(__file__).resolve().parent.parent / "drafts"


def main():
    args = [a for a in sys.argv[1:] if a != "--undirected"]
    directed = "--undirected" not in sys.argv

    if len(args) != 3:
        print("Використання: python new_edge.py <from_id> <to_id> <type> [--undirected]")
        sys.exit(2)

    from_id, to_id, type_ = args

    DRAFTS_DIR.mkdir(parents=True, exist_ok=True)
    out_path = DRAFTS_DIR / f"edge_{from_id}__{to_id}.json"
    if out_path.exists():
        print(f"Чернетка вже існує: {out_path}")
        sys.exit(1)

    draft = edge_template(id_from=from_id, id_to=to_id, type_=type_, directed=directed)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(draft, f, ensure_ascii=False, indent=2)

    print(f"Створено порожню чернетку: {out_path}")
    print("Наступний крок: дослідження (веб-пошук джерел) і заповнення period/description.")


if __name__ == "__main__":
    main()
