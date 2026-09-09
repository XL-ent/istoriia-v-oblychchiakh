"""
Генерує ПОРОЖНІЙ каркас чернетки Person за схемою. Без пошуку, без
інтерактивного вводу, без жодного факту — лише структура.

Використання:
    python new_person.py "Михайло Грушевський"

Результат: drafts/person_<slug>.json
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from schema import person_template

DRAFTS_DIR = Path(__file__).resolve().parent.parent / "drafts"

_translit_map = {
    "а": "a", "б": "b", "в": "v", "г": "h", "ґ": "g", "д": "d", "е": "e",
    "є": "ie", "ж": "zh", "з": "z", "и": "y", "і": "i", "ї": "i", "й": "i",
    "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r",
    "с": "s", "т": "t", "у": "u", "ф": "f", "х": "kh", "ц": "ts", "ч": "ch",
    "ш": "sh", "щ": "shch", "ь": "", "ю": "iu", "я": "ia", "'": "", "’": "",
    "ё": "e", "ъ": "", "ы": "y", "э": "e",
}


def slugify(name: str) -> str:
    lowered = name.strip().lower()
    transliterated = "".join(_translit_map.get(ch, ch) for ch in lowered)
    slug = re.sub(r"[^a-z0-9]+", "-", transliterated).strip("-")
    slug = re.sub(r"-+", "-", slug)
    return slug


def main():
    if len(sys.argv) != 2:
        print('Використання: python new_person.py "Ім\'я Прізвище"')
        sys.exit(2)

    requested_name = sys.argv[1].strip()
    slug = slugify(requested_name)
    if not slug:
        print("Не вдалося отримати slug з імені.")
        sys.exit(1)

    DRAFTS_DIR.mkdir(parents=True, exist_ok=True)
    out_path = DRAFTS_DIR / f"person_{slug}.json"
    if out_path.exists():
        print(f"Чернетка вже існує: {out_path}")
        sys.exit(1)

    draft = person_template(id_=slug, requested_name=requested_name)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(draft, f, ensure_ascii=False, indent=2)

    print(f"Створено порожню чернетку: {out_path}")
    print("Наступний крок: дослідження (веб-пошук джерел) і заповнення полів.")


if __name__ == "__main__":
    main()
