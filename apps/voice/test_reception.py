from bot import system_prompt


def test_receptionist_prompt_has_no_screening_rules():
    p = system_prompt({"kind": "receptionist", "prompt": "You answer for Sai Clinic.", "voiceStyle": "professional"}, "en")
    assert p.startswith("You answer for Sai Clinic.")
    assert "candidate" not in p
    assert "end_call" in p


def test_screening_prompt_unchanged():
    assert "job candidate" in system_prompt({"prompt": "Screen for Java."}, "en")


if __name__ == "__main__":  # CI runs the files as plain scripts
    for _name, _fn in list(globals().items()):
        if _name.startswith("test_") and callable(_fn):
            _fn()
    print("ok")
