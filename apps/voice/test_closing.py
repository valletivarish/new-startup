"""Run: python test_closing.py — the company's own closing line is what is said when the model hangs up without a goodbye (BRD C15)."""
import phrases
import test_run_call as h


def spoken_when_the_model_hangs_up_silently(plan):
    async def go():
        async with h.Call(plan, [("say", "", [("end_call", {"reason": "completed"})])]) as call:
            await call.person("Thank you, that is all.")
            assert await call.finished(15)
            return h.H["voice"].spoken

    return h.run(go())


def test_the_assistants_closing_line_is_said_once_in_english_and_in_the_call_language():
    base = {**h.PLAN, "kind": "assistant"}
    assert spoken_when_the_model_hangs_up_silently({**base, "closing": "Thanks for calling City Foods."}) == ["Thanks for calling City Foods."]
    hindi = "सिटी फूड्स को कॉल करने के लिए धन्यवाद।"
    assert spoken_when_the_model_hangs_up_silently({**base, "language": "hi", "closing": hindi}) == [hindi]


def test_without_a_closing_line_the_general_goodbye_is_said():
    assert spoken_when_the_model_hangs_up_silently({**h.PLAN, "kind": "assistant", "closing": ""}) == [phrases.GOODBYE_DONE_ASSISTANT["en"]]


def test_a_receptionist_with_an_assistant_behind_it_says_that_assistants_closing_line():
    plan = {**h.PLAN, "kind": "receptionist", "closing": "Thanks for calling Sai Clinic."}
    assert spoken_when_the_model_hangs_up_silently(plan) == ["Thanks for calling Sai Clinic."]
    assert spoken_when_the_model_hangs_up_silently({**h.PLAN, "kind": "receptionist"}) == [phrases.GOODBYE_DONE_RECEPTION["en"]]


if __name__ == "__main__":
    test_the_assistants_closing_line_is_said_once_in_english_and_in_the_call_language()
    test_without_a_closing_line_the_general_goodbye_is_said()
    test_a_receptionist_with_an_assistant_behind_it_says_that_assistants_closing_line()
    print("ok")
