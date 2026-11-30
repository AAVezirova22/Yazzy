import asyncio
import dataclasses
from types import SimpleNamespace

import pytest

from yazzy.modules.advisor import model


class Fake:
    name = "LIVE_MODEL"

    def __init__(self, reply=None, error=None, delay=0.0):
        self.reply, self.error, self.delay, self.seen = reply, error, delay, []

    async def explain(self, evidence):
        self.seen.append(evidence)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        return self.reply


def use(monkeypatch, client):
    monkeypatch.setattr(model, "model_client", lambda: client)


def ask(client, message, language=None):
    v = client.get("/api/v1/vehicles").json()[0]
    body = {"vehicleId": v["id"], "message": message}
    if language:
        body["language"] = language
    r = client.post("/api/v1/assistant/messages", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def configure(monkeypatch, **values):
    monkeypatch.setattr(model, "settings", dataclasses.replace(model.settings, **values))


def test_without_a_key_the_mock_answers_with_the_evidence_card(client, monkeypatch):
    configure(monkeypatch, advisor_key="", advisor_url="", advisor_model="")
    assert isinstance(model.model_client(), model.MockModelClient)
    r = ask(client, "How is my car doing?")
    assert r["provider"] == "DETERMINISTIC_EVIDENCE_ADVISOR"
    assert r["text"] and "evidenceText" not in r


def test_a_key_chooses_claude_and_a_url_chooses_the_compatible_endpoint(monkeypatch):
    configure(monkeypatch, advisor_key="k", advisor_url="", advisor_model="")
    chosen = model.model_client()
    assert isinstance(chosen, model.ClaudeModelClient) and chosen.model == "claude-opus-5-5"
    configure(
        monkeypatch, advisor_key="k", advisor_url="https://llm.example/v1/chat", advisor_model="m"
    )
    assert isinstance(model.model_client(), model.LiveModelClient)


def test_the_live_model_words_the_reply_and_the_card_text_is_kept(client, monkeypatch):
    fake = Fake(reply="  Your car looks fine from what was recorded.  ")
    use(monkeypatch, fake)
    r = ask(client, "How is my car doing?", "en")
    assert r["text"] == "Your car looks fine from what was recorded."
    assert r["provider"] == "LIVE_MODEL" and r["evidenceText"]
    evidence = fake.seen[0]
    assert evidence["question"] == "How is my car doing?" and evidence["language"] == "en"
    assert evidence["card"]["text"] == r["evidenceText"]
    assert set(evidence["vehicle"]) == {"make", "model", "year"}


@pytest.mark.parametrize("fake", [Fake(error=RuntimeError("down")), Fake(reply="   ")])
def test_a_failing_or_empty_model_falls_back_to_the_card(client, monkeypatch, fake):
    use(monkeypatch, fake)
    r = ask(client, "How is my car doing?")
    assert r["provider"] == "DETERMINISTIC_EVIDENCE_ADVISOR" and "evidenceText" not in r


def test_a_slow_model_times_out_to_the_card(client, monkeypatch):
    monkeypatch.setattr(model, "TIMEOUT_SECONDS", 0.05)
    use(monkeypatch, Fake(reply="late", delay=1))
    r = ask(client, "How is my car doing?")
    assert r["text"] != "late" and r["provider"] == "DETERMINISTIC_EVIDENCE_ADVISOR"


def test_refusals_tasks_and_service_lists_never_reach_the_model(client, monkeypatch):
    fake = Fake(reply="model words")
    use(monkeypatch, fake)
    for message in ["Clear all fault codes", "Schedule an inspection", "When is my next service?"]:
        assert ask(client, message)["text"] != "model words", message
    assert fake.seen == []


def test_claude_client_rejects_a_reply_that_did_not_finish(monkeypatch):
    claude = model.ClaudeModelClient("k")
    sent = {}

    async def create(**kwargs):
        sent.update(kwargs)
        return SimpleNamespace(stop_reason="refusal", content=[])

    monkeypatch.setattr(claude.client.beta.messages, "create", create)
    evidence = {"question": "q", "language": "bg", "vehicle": {}, "card": {"text": "t"}}
    with pytest.raises(RuntimeError):
        asyncio.run(claude.explain(evidence))
    assert sent["model"] == "claude-opus-5-5" and sent["fallbacks"] == "default"
    assert '"language": "Bulgarian"' in sent["messages"][0]["content"]
