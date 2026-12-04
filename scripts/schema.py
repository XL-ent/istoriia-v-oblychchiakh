"""
Схема даних проєкту "Граф історії України".

Ключова ідея: будь-яке ЗМІСТОВНЕ (фактичне, інтерпретаційне) поле — це не
голе значення, а "мічене поле" (labeled field):

    {
        "value": "0882",       # машинно-читомий (для сортування/таймлайну)
        "display": "бл. 882",  # людський вигляд
        "precision": "exact | approximate | century | disputed",
        "confidence": "green | yellow | red",
        "sources": ["source_id_1", "source_id_2"]
    }

Правило (визначене користувачем):
    2+ незалежні джерела -> green
    1 джерело / непряме підтвердження -> yellow
    інтерпретація без прямого джерела -> red
    джерела немає взагалі -> ПОЛЕ ЛИШАЄТЬСЯ ПОРОЖНІМ
    (порожнє поле краще за вигаданий факт)

Порожнє мічене поле виглядає так:
    {"value": None, "display": None, "precision": None,
     "confidence": None, "sources": []}

Цей модуль не виконує I/O — лише визначає форму даних і допоміжні
конструктори/шляхи "змістовних" полів для validate.py.
"""

from __future__ import annotations

from typing import Any


def labeled_field(
    value: Any = None,
    display: Any = None,
    precision: str | None = None,
    confidence: str | None = None,
    sources: list[str] | None = None,
) -> dict:
    """Порожнє або заповнене мічене поле."""
    return {
        "value": value,
        "display": display,
        "precision": precision,
        "confidence": confidence,
        "sources": sources or [],
    }


def is_labeled_field(obj: Any) -> bool:
    return (
        isinstance(obj, dict)
        and set(obj.keys()) == {"value", "display", "precision", "confidence", "sources"}
    )


def is_field_filled(field: dict) -> bool:
    """Чи є в міченому полі хоч якийсь контент (value або display)."""
    if not is_labeled_field(field):
        return False
    return field.get("value") not in (None, "", []) or field.get("display") not in (None, "", [])


def role_template() -> dict:
    return {
        "title": labeled_field(),
        "from": labeled_field(),
        "to": labeled_field(),
    }


def fact_template() -> dict:
    """Ключовий факт біографії: коли (мічене поле) + що сталося (мічене поле)."""
    return {
        "when": labeled_field(),
        "text": labeled_field(),
    }


def person_template(id_: str | None = None, requested_name: str | None = None) -> dict:
    """Порожній каркас чернетки Person. Без вигаданих значень."""
    return {
        "id": id_,
        "name": labeled_field(),
        "name_variants": [],
        "born": labeled_field(),
        "died": labeled_field(),
        "birth_place": labeled_field(),
        "death_place": labeled_field(),
        "death_circumstances": labeled_field(),
        "tags": [],
        "primary_domain": None,  # необов'язково: смуга в режимі «Смуги доменів» (інакше — за кількістю тегів)
        "epochs": [],
        "summary": labeled_field(),
        "roles": [],
        "facts": [],  # ключові факти: [{when, text}], див. fact_template()
        "ideas": [],  # ідеї та погляди в часі: [{when, text}] — як змінювались
        "inspirations": [],  # чим/ким надихався: [{person: id|None, text}]
        "seen_by": [],  # яким його бачили сучасники: [{person: id|None, text}]
        "confidence": None,  # обчислюється автоматично merge.py, вручну не редагувати
        "sources": [],  # автоматично зведений список джерел по всіх полях
        "updated_at": None,
        "_meta": {
            "requested_name": requested_name,
            "kind": "person",
        },
    }


def edge_template(
    id_from: str | None = None,
    id_to: str | None = None,
    type_: str | None = None,
    directed: bool | None = None,
) -> dict:
    """Порожній каркас чернетки Edge (зв'язку)."""
    return {
        "from": id_from,
        "to": id_to,
        "type": type_,
        "directed": directed,
        "period": {
            "from": labeled_field(),
            "to": labeled_field(),
        },
        "description": labeled_field(),
        "confidence": None,  # обчислюється автоматично merge.py
        "sources": [],
        "updated_at": None,
        "_meta": {
            "kind": "edge",
        },
    }


def epoch_template(id_: str | None = None) -> dict:
    return {
        "id": id_,
        "name": labeled_field(),
        "from": labeled_field(),
        "to": labeled_field(),
        "summary": labeled_field(),
        "parent_epoch": None,
        "confidence": None,
        "sources": [],
        "updated_at": None,
        "_meta": {"kind": "epoch"},
    }


def work_template(id_: str | None = None) -> dict:
    return {
        "id": id_,
        "title": labeled_field(),
        "year": labeled_field(),
        "type": None,  # поема, роман, стаття, журнал...
        "authors": [],  # [{person, role}] — автор(и), редактор, співзасновник
        "context": [],  # [мічене поле] — обставини появи: що відбувалось, що переживав автор
        "events": [],  # id подій з events.json, з якими твір пов'язаний
        "links": [],  # [{label, url}] — де прочитати/подивитися (без російських ресурсів)
        "summary": labeled_field(),
        "mentions": [],  # [{person, note: мічене поле}] — кого твір згадує або хто долучився
        "confidence": None,
        "sources": [],
        "updated_at": None,
        "_meta": {"kind": "work"},
    }


def event_template(id_: str | None = None) -> dict:
    """Порожній каркас чернетки Event (подія, що вплинула на людей).

    domains — id з data/domains.json (структурне поле, без sources).
    impacts — вплив події на людей: person (id), kind (життя/статус/творчість)
    і description — мічене поле з джерелами, як усі факти.
    """
    return {
        "id": id_,
        "name": labeled_field(),
        "from": labeled_field(),
        "to": labeled_field(),
        "domains": [],
        "summary": labeled_field(),
        "impacts": [],
        "confidence": None,  # обчислюється автоматично merge.py
        "sources": [],
        "updated_at": None,
        "_meta": {"kind": "event"},
    }


def impact_template(person: str | None = None, kind: str | None = None) -> dict:
    return {"person": person, "kind": kind, "description": labeled_field()}


def source_template(id_: str | None = None) -> dict:
    return {
        "id": id_,
        "url": None,
        "title": None,
        "accessed": None,
    }


# Шляхи до "змістовних" (потребують sources+confidence, якщо заповнені)
# міченних полів усередині кожного типу сутності. Використовується validate.py.
# Формат шляху: кортеж рядків/"*" (елемент списку).
CONTENT_FIELD_PATHS: dict[str, list[tuple]] = {
    "person": [
        ("name",),
        ("born",),
        ("died",),
        ("birth_place",),
        ("death_place",),
        ("death_circumstances",),
        ("summary",),
        ("roles", "*", "title"),
        ("roles", "*", "from"),
        ("roles", "*", "to"),
        ("facts", "*", "when"),
        ("facts", "*", "text"),
        ("ideas", "*", "when"),
        ("ideas", "*", "text"),
        ("inspirations", "*", "text"),
        ("seen_by", "*", "text"),
    ],
    "edge": [
        ("period", "from"),
        ("period", "to"),
        ("description",),
    ],
    "epoch": [
        ("name",),
        ("from",),
        ("to",),
        ("summary",),
    ],
    "work": [
        ("title",),
        ("year",),
        ("summary",),
        ("context", "*"),
        ("mentions", "*", "note"),
    ],
    "event": [
        ("name",),
        ("from",),
        ("to",),
        ("summary",),
        ("impacts", "*", "description"),
    ],
    # об'єднання: братство, товариство, партія — люди в групі на період
    "group": [
        ("name",),
        ("from",),
        ("to",),
        ("place",),
        ("goal",),
        ("documents", "*"),
        ("members", "*", "role"),
        ("other_members",),
        ("end",),
        ("legacy",),
    ],
}

# Типи впливу події на людину (погоджено з Михайлом 2026-12-02).
VALID_IMPACT_KINDS = {"життя", "статус", "творчість"}

VALID_CONFIDENCE = {"green", "yellow", "red"}
VALID_PRECISION = {"exact", "approximate", "century", "disputed"}
