"""Run: python test_speech_text.py — money, dates, big numbers and phone numbers come out the way they are said."""
import asyncio

from speech_text import SpeakableText, number_words, speakable


def test_numbers_are_read_the_indian_way():
    assert number_words(4500) == "four thousand five hundred"
    assert number_words(150000) == "one lakh fifty thousand"
    assert number_words(1500000) == "fifteen lakh"
    assert number_words(23456789) == "two crore thirty four lakh fifty six thousand seven hundred eighty nine"


def test_money_and_percent():
    assert speakable("It costs ₹4,500.") == "It costs four thousand five hundred rupees."
    assert speakable("Rs. 1,50,000/- a month") == "one lakh fifty thousand rupees a month"
    assert speakable("Pay 250 rupees and 50 paise") == "Pay two hundred fifty rupees and 50 paise"
    assert speakable("Rs 99.50") == "ninety nine rupees and fifty paise"
    assert speakable("About 12.5% off") == "About twelve point five percent off"


def test_dates_day_first():
    assert speakable("Your visit is on 23/12/2026.") == "Your visit is on the twenty third of December, twenty twenty six."
    assert speakable("Booked for 2027-01-02") == "Booked for the second of January, twenty twenty seven"
    assert speakable("On 12/03/2005") == "On the twelfth of March, two thousand five"
    # Not a date: left for the voice.
    assert speakable("Version 45/13/2026") == "Version 45/13/2026"


def test_phone_numbers_in_two_groups():
    assert speakable("Call 98765 43210") == "Call nine eight seven six five, four three two one zero"
    assert speakable("on +91 9876543210.") == "on nine eight seven six five, four three two one zero."


def test_ids_and_other_languages_are_left_alone():
    assert speakable("Your order 12345 and ticket A-42") == "Your order 12345 and ticket A-42"
    assert speakable("आपका ऑर्डर ₹4,500 का है", "hi") == "आपका ऑर्डर ₹4,500 का है"
    assert speakable("No digits here.") == "No digits here."


def test_the_filter_runs_on_a_sentence():
    assert asyncio.run(SpeakableText("en").filter("That is ₹2,000.")) == "That is two thousand rupees."


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("ok")
