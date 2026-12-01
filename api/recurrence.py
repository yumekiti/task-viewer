"""Recurring tasks: the rule format and the next due date (docs/spec/task-store.md "Recurrence").

Rules are short machine-readable strings, chosen from a select in the viewer and passed as-is by the CLI;
free text is never parsed (AGENTS.md):

- ``daily``            every day
- ``every:N``          every N days (1-365)
- ``weekly:mon,thu``   those weekdays every week
- ``monthly:D``        day D (1-31) every month; a day the month lacks becomes its last day
"""

from __future__ import annotations

import calendar
import re
from datetime import date, timedelta

WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
_RULE = re.compile(r"^(daily|every:(\d{1,3})|weekly:([a-z]{3}(?:,[a-z]{3})*)|monthly:(\d{1,2}))$")


class RecurrenceError(ValueError):
    pass


def validate(rule: str) -> str:
    match = _RULE.match(rule or "")
    if not match:
        raise RecurrenceError("recurrence must be daily, every:N, weekly:mon,thu or monthly:D")
    if match.group(2) is not None and not 1 <= int(match.group(2)) <= 365:
        raise RecurrenceError("every:N needs N between 1 and 365")
    if match.group(3) is not None:
        days = match.group(3).split(",")
        if any(day not in WEEKDAYS for day in days) or len(set(days)) != len(days):
            raise RecurrenceError("weekly: needs distinct days from " + ",".join(WEEKDAYS))
        # Store weekdays in calendar order so the same rule is always written the same way.
        return "weekly:" + ",".join(day for day in WEEKDAYS if day in days)
    if match.group(4) is not None and not 1 <= int(match.group(4)) <= 31:
        raise RecurrenceError("monthly:D needs D between 1 and 31")
    return rule


def _month_day(year: int, month: int, day: int) -> date:
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def next_due(rule: str, base: date, today: date) -> date:
    """The first date after ``today`` that fits the rule, counted from ``base`` (the current due date).

    Completing an overdue task therefore never creates an already overdue next one.
    """
    rule = validate(rule)
    if rule == "daily":
        return max(base, today) + timedelta(days=1)
    if rule.startswith("every:"):
        step = int(rule.split(":")[1])
        candidate = base + timedelta(days=step)
        if candidate <= today:
            missed = (today - candidate).days // step + 1
            candidate += timedelta(days=missed * step)
        return candidate
    if rule.startswith("weekly:"):
        wanted = {WEEKDAYS.index(day) for day in rule.split(":")[1].split(",")}
        candidate = max(base, today) + timedelta(days=1)
        while candidate.weekday() not in wanted:
            candidate += timedelta(days=1)
        return candidate
    day = int(rule.split(":")[1])
    reference = max(base, today)
    year, month = reference.year, reference.month
    candidate = _month_day(year, month, day)
    while candidate <= reference:
        month += 1
        if month > 12:
            year, month = year + 1, 1
        candidate = _month_day(year, month, day)
    return candidate
