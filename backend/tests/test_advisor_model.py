import asyncio
import dataclasses

import httpx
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


def test_a_key_chooses_deepseek_flash_and_a_url_chooses_another_endpoint(monkeypatch):
    configure(monkeypatch, advisor_key="k", advisor_url="", advisor_model="")
    chosen = model.model_client()
    assert isinstance(chosen, model.LiveModelClient)
    assert (chosen.url, chosen.model) == (
        "https://api.deepseek.com/chat/completions",
        "deepseek-flash",
    )
    body = chosen.body({"question": "q", "language": "bg", "card": {"text": "t"}, "car": {}})
    assert body["thinking"] == {"type": "enabled"} and body["reasoning_effort"] == "low"
    assert '"language": "Bulgarian"' in body["messages"][1]["content"]
    configure(
        monkeypatch, advisor_key="k", advisor_url="https://llm.example/v1/chat", advisor_model="m"
    )
    other = model.model_client()
    assert (other.url, other.model) == ("https://llm.example/v1/chat", "m")
    assert "thinking" not in other.body({"language": "en", "card": {"text": "t"}, "car": {}})


def test_the_live_model_words_the_reply_and_the_card_text_is_kept(client, monkeypatch):
    fake = Fake(reply="  Your car looks fine from what was recorded.  ")
    use(monkeypatch, fake)
    r = ask(client, "How is my car doing?", "en")
    assert r["text"] == "Your car looks fine from what was recorded."
    assert r["provider"] == "LIVE_MODEL" and r["evidenceText"]
    evidence = fake.seen[0]
    assert evidence["question"] == "How is my car doing?" and evidence["language"] == "en"
    assert evidence["card"]["text"] == r["evidenceText"]
    assert {"make", "model", "year"} <= set(evidence["car"]["vehicle"])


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


def test_the_model_sees_the_cars_current_data_but_not_its_identity(client, enrolled, monkeypatch):
    from test_api import payload, upload

    vehicle, enrol = enrolled
    profile = {
        "vin": "JTDKB20U403123456",
        "stored": ["P0171"],
        "mil": True,
        "signals": {"COOLANT_TEMP": 91},
        "signalsAt": 1764500000000,
        "parked": {"latitude": 42.5, "longitude": 27.4, "at": 1764500000000},
    }
    r = client.patch(
        "/api/v1/vehicles/" + vehicle["id"],
        json={"version": vehicle["version"], "profile": profile},
    )
    assert r.status_code == 200, r.text
    assert upload(client, enrol, payload(enrol)).status_code in (200, 201, 202)
    fake = Fake(reply="Lean code P0171 is stored.")
    use(monkeypatch, fake)
    assert ask(client, "What do my readings say?")["text"] == "Lean code P0171 is stored."
    car = fake.seen[0]["car"]
    assert car["lastCarReport"]["stored"] == ["P0171"] and car["lastCarReport"]["mil"] is True
    assert car["lastCarReport"]["signalsAt"].startswith("2025-11-30")
    rpm = car["recentReadings"]["signals"]["ENGINE_RPM"]
    assert rpm["value"] == 1600 and rpm["min"] == rpm["max"] == 1600
    text = str(car)
    assert "JTDKB20U403123456" not in text and "42.5" not in text and "latitude" not in text


def test_deepseek_reply_cut_short_falls_back(monkeypatch):
    live = model.LiveModelClient("https://api.deepseek.com/chat/completions", "k", "deepseek-flash")

    def handler(request):
        return httpx.Response(
            200, json={"choices": [{"finish_reason": "length", "message": {"content": "half"}}]}
        )

    real = httpx.AsyncClient
    monkeypatch.setattr(
        model.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw)
    )
    with pytest.raises(RuntimeError):
        asyncio.run(live.explain({"language": "en", "card": {"text": "t"}, "car": {}}))
