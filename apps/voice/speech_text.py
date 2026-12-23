"""How a sentence is prepared before the voice says it (BRD E9): money, dates, big numbers and phone numbers
the Indian way. Rules about the shape of the text, never a list of words: nothing for a customer to maintain.

Only English text is changed. The other languages' voices read their own digits; an order number such as
12345 is left alone so it is read digit by digit.
"""

from __future__ import annotations

import re

from pipecat.utils.text.base_text_filter import BaseTextFilter

ONES = (
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
    "seventeen eighteen nineteen"
).split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
MONTHS = "January February March April May June July August September October November December".split()
ORDINALS = {1: "first", 2: "second", 3: "third", 5: "fifth", 8: "eighth", 9: "ninth", 12: "twelfth"}


def _below_hundred(n: int) -> str:
    if n < 20:
        return ONES[n]
    return TENS[n // 10] + (f" {ONES[n % 10]}" if n % 10 else "")


def _below_thousand(n: int) -> str:
    if n < 100:
        return _below_hundred(n)
    rest = f" {_below_hundred(n % 100)}" if n % 100 else ""
    return f"{ONES[n // 100]} hundred{rest}"


def number_words(n: int) -> str:
    """4500 -> four thousand five hundred; 1500000 -> fifteen lakh; 120000000 -> twelve crore."""
    if n < 100:
        return _below_hundred(n)
    parts = []
    for size, name in ((10_000_000, "crore"), (100_000, "lakh"), (1000, "thousand")):
        if n >= size:
            top, n = divmod(n, size)
            parts.append(f"{number_words(top)} {name}")
    if n:
        parts.append(_below_thousand(n))
    return " ".join(parts)


def ordinal(n: int) -> str:
    if n in ORDINALS:
        return ORDINALS[n]
    if n < 20:
        return ONES[n] + "th"
    tens, one = divmod(n, 10)
    if one == 0:
        return TENS[tens][:-1] + "ieth"
    return f"{TENS[tens]} {ordinal(one)}"


def year_words(y: int) -> str:
    if 2000 <= y < 2010:
        return "two thousand" + (f" {ONES[y - 2000]}" if y > 2000 else "")
    return f"{_below_hundred(y // 100)} {_below_hundred(y % 100) if y % 100 else 'hundred'}"


def _digits(s: str) -> str:
    return " ".join(ONES[int(c)] for c in s)


def _amount(raw: str) -> str:
    whole, _, paise = raw.replace(",", "").partition(".")
    words = f"{number_words(int(whole or 0))} rupee{'s' if int(whole or 0) != 1 else ''}"
    if paise and int(paise):
        words += f" and {number_words(int(paise.ljust(2, '0')[:2]))} paise"
    return words


AMOUNT = r"(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d{1,2})?"
MONEY_BEFORE = re.compile(r"(?:₹|\bRs\.?|\bINR)\s*" + AMOUNT + r"(?:\s*/-)?", re.I)
MONEY_AFTER = re.compile(r"(?<![\d,.])" + AMOUNT + r"\s*(?:rupees|rs\b\.?)", re.I)
BIG_NUMBER = re.compile(r"(?<![\d,.\w])(\d{1,3}(?:,\d{2,3})+)(?![\d,\w])")
PERCENT = re.compile(r"(?<![\d.])(\d+)(?:\.(\d+))?\s?%")
MOBILE = re.compile(r"(?<![\d+])(?:(?:\+|00)?91[\s-]?)?([6-9]\d{4})[\s-]?(\d{5})(?!\d)")
DAY_FIRST = re.compile(r"(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?![\d/])")
ISO_DATE = re.compile(r"(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])")


def _date(day: int, month: int, year: int, fallback: str) -> str:
    if not (1 <= month <= 12 and 1 <= day <= 31):
        return fallback
    return f"the {ordinal(day)} of {MONTHS[month - 1]}, {year_words(year)}"


def speakable(text: str, lang: str = "en") -> str:
    """The same sentence with money, dates, large numbers, percentages and phone numbers written as they are said."""
    if lang != "en" or not any(c.isdigit() for c in text):
        return text
    text = MONEY_BEFORE.sub(lambda m: _amount(m.group(1) + (m.group(2) or "")), text)
    text = MONEY_AFTER.sub(lambda m: _amount(m.group(1) + (m.group(2) or "")), text)
    text = ISO_DATE.sub(lambda m: _date(int(m.group(3)), int(m.group(2)), int(m.group(1)), m.group(0)), text)
    text = DAY_FIRST.sub(lambda m: _date(int(m.group(1)), int(m.group(2)), int(m.group(3)), m.group(0)), text)
    text = MOBILE.sub(lambda m: f"{_digits(m.group(1))}, {_digits(m.group(2))}", text)
    text = PERCENT.sub(lambda m: f"{number_words(int(m.group(1)))}{' point ' + _digits(m.group(2)) if m.group(2) else ''} percent", text)
    return BIG_NUMBER.sub(lambda m: number_words(int(m.group(1).replace(",", ""))), text)


class SpeakableText(BaseTextFilter):
    """Runs on each sentence the voice is about to say. Voices that take text word by word are not given it."""

    def __init__(self, lang: str):
        self.lang = lang

    async def filter(self, text: str) -> str:
        return speakable(text, self.lang)
