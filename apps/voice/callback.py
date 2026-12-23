"""'Call me later': what the model needs to know about the clock, and what we keep of the time it agreed.

India has one time zone and no daylight saving, so a fixed +05:30 offset is exact and needs no tz database
(the slim container image has none). The model never works out "tomorrow" from its own sense of the date.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def india_now() -> datetime:
    return datetime.now(IST)


def _hours(plan_hours) -> tuple[int, int] | None:
    """The plan's calling hours as (start, end), or None when missing, malformed or all day."""
    try:
        start, end = int(plan_hours["startHour"]), int(plan_hours["endHour"])
    except (TypeError, KeyError, ValueError):
        return None
    if not (0 <= start < end <= 24) or (start, end) == (0, 24):
        return None
    return start, end


def _label(hour: int) -> str:
    return "noon" if hour == 12 else f"{hour % 12 or 12} {'am' if hour < 12 else 'pm'}"


def clock_rule(now: datetime, plan_hours=None, stop_reason: str = "candidate_asked_to_stop", can_call_back: bool = True) -> str:
    """The prompt text for 'call me later': today's date and time, the day names, the company's hours.

    `can_call_back` false (the API would not place the call back): no times, only an honest goodbye.
    """
    if not can_call_back:
        return (
            "If the person says it is not a good time, say they are welcome to call again whenever it suits them, "
            f"say goodbye, then call end_call with reason '{stop_reason}'. We cannot ring them back, so never offer "
            "or promise a call back."
        )
    tomorrow = now + timedelta(days=1)
    text = (
        f"Right now it is {now:%A %d %B %Y}, {now.strftime('%I:%M %p').lstrip('0').lower()} in India (IST). Tomorrow is {tomorrow:%A %d %B %Y}. "
        "If the person says it is not a good time and asks you to call back later, agree one day and time with "
        "them (if they have none in mind, offer one yourself, for example later today or tomorrow morning), say it "
        "back in one short sentence, say goodbye, then call end_call with reason 'callback_requested' and time as "
        "that moment in India time written like 2026-12-23T16:00. Leave time out only if they refuse to name or "
        "accept any time. If it is not a good time and they do not want a call back, end with "
        f"'{stop_reason}' instead."
    )
    hours = _hours(plan_hours)
    if hours:
        text += (
            f" This company only phones between {_label(hours[0])} and {_label(hours[1])} India time: if they "
            "ask for a time outside that, offer the nearest time inside it."
        )
    return text


def callback_at(raw, plan_hours, now: datetime) -> str | None:
    """The agreed time as ISO 8601 with +05:30, moved to the next opening when it falls outside the calling hours.

    None when no time was named, it cannot be read, or it is already in the past.
    """
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        when = datetime.fromisoformat(raw.strip())
    except ValueError:
        return None
    when = (when.replace(tzinfo=IST) if when.tzinfo is None else when.astimezone(IST)).replace(second=0, microsecond=0)
    if when < now - timedelta(minutes=1):
        return None
    hours = _hours(plan_hours)
    if hours and not hours[0] <= when.hour < hours[1]:
        start = hours[0]
        day = when.replace(hour=0, minute=0)
        # Before opening: that day's opening. After closing: the next day's. Never earlier than asked.
        when = day + timedelta(hours=start, days=0 if when.hour < start else 1)
    return when.isoformat()
