"""The Gmail question shows everyone the email goes to: Cc was sent but never shown."""

from walaa.tools import gmail


def test_the_question_shows_cc_as_it_will_be_sent():
    values = {"to": "me@example.com", "cc": ["Sara <sara@example.com>", "x@example.org"], "subject": "مرحبا", "text": "hi"}
    q = gmail.question(values)
    assert "To: me@example.com" in q and "Cc: sara@example.com, x@example.org" in q and "مرحبا" in q
    msg = gmail.message(values)
    for addr in msg["Cc"].split(", "):
        assert addr in q  # nothing goes to an address the question didn't show
    assert "Cc:" not in gmail.question({"to": "me@example.com", "text": "hi"})
    assert "Cc: not an address" in gmail.question({"to": "me@example.com", "cc": "not an address"})
