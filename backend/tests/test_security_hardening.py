import pytest
from fastapi import HTTPException
from sqlalchemy import select, update

from yazzy.api.main import claim_version
from yazzy.infrastructure.db import transaction
from yazzy.infrastructure.models import Vehicle


def test_erasing_a_vehicle_clears_its_documents_and_car_report(client):
    car = client.get("/api/v1/vehicles").json()[0]
    docs = {"plate": "A2612PT", "vin": "JTDKB20U403123456", "gtpUntil": "2027-03-12"}
    profile = {"vin": "JTDKB20U403123456", "parked": {"latitude": 42.5, "longitude": 27.4, "at": 1}}
    saved = client.patch(
        f"/api/v1/vehicles/{car['id']}",
        json={"version": car["version"], "documents": docs, "profile": profile},
    )
    assert saved.status_code == 200, saved.text
    version = saved.json()["version"]
    archived = client.patch(
        f"/api/v1/vehicles/{car['id']}", json={"version": version, "archived": True}
    )
    assert archived.status_code == 200, archived.text
    erased = client.post(
        f"/api/v1/vehicles/{car['id']}/erase", params={"confirm_name": car["name"]}
    )
    assert erased.status_code == 200, erased.text
    after = client.get(f"/api/v1/vehicles/{car['id']}").json()
    assert after.get("documents") is None and after.get("profile") is None
    assert "A2612PT" not in str(after) and "JTDKB20U403123456" not in str(after)
    # A stale phone must not write them back.
    late = client.patch(
        f"/api/v1/vehicles/{car['id']}",
        json={"version": after["version"], "documents": docs},
    )
    assert late.status_code == 409 and "VEHICLE_ARCHIVED" in late.text


def test_two_edits_of_the_same_version_produce_one_winner(client):
    car = client.get("/api/v1/vehicles").json()[0]
    first = client.patch(
        f"/api/v1/vehicles/{car['id']}", json={"version": car["version"], "name": "First"}
    )
    second = client.patch(
        f"/api/v1/vehicles/{car['id']}", json={"version": car["version"], "name": "Second"}
    )
    assert (first.status_code, second.status_code) == (200, 409)
    assert client.get(f"/api/v1/vehicles/{car['id']}").json()["name"] == "First"


def test_the_version_check_is_one_conditional_write(client):
    """Both requests read version N; the database, not the earlier read, decides who wins."""
    car = client.get("/api/v1/vehicles").json()[0]
    with transaction() as db:
        record = db.scalar(select(Vehicle).where(Vehicle.id == car["id"]))
        tenant = record.tenant_id
        stale = record.version
        # A concurrent writer got there first, after our read.
        db.execute(
            update(Vehicle)
            .where(Vehicle.id == car["id"], Vehicle.tenant_id == tenant)
            .values(version=stale + 1)
        )
        with pytest.raises(HTTPException) as lost:
            claim_version(db, Vehicle, record, stale)
        assert lost.value.status_code == 409


def test_claiming_the_shared_garage_retires_the_shared_sign_in():
    from fastapi.testclient import TestClient

    from yazzy.api.main import app

    with TestClient(app) as phone:
        shared = phone.post("/api/v1/auth/demo?mode=personal")
        assert shared.status_code == 200
        phone.headers["X-CSRF-Token"] = shared.json()["csrfToken"]
        mine = phone.post(
            "/api/v1/auth/register",
            json={"email": "owner@example.com", "password": "correct horse battery", "claim": True},
        )
        assert mine.status_code == 201 and mine.json()["tenantId"] == "personal-sandbox"
        # The shared session that made the claim no longer reaches the workspace...
        assert phone.get("/api/v1/vehicles").status_code in (401, 403)
    with TestClient(app) as other:
        # ... and neither does a new shared sign-in.
        again = other.post("/api/v1/auth/demo?mode=personal")
        assert again.status_code == 403 and "WORKSPACE_CLAIMED" in again.text
        # The synthetic fleet still opens on its own.
        assert other.post("/api/v1/auth/demo?mode=fleet").status_code == 200


def test_only_workspace_owners_set_the_deletion_cutoff():
    from yazzy.infrastructure.models import Membership, Preference
    from yazzy.retention import purge

    with transaction("personal-sandbox") as db:
        db.add(Membership(tenant_id="personal-sandbox", subject="account:member", role="MEMBER"))
        db.add(
            Preference(
                tenant_id="personal-sandbox", actor="local-personal", raw_days=60, route_days=120
            )
        )
        db.add(
            Preference(
                tenant_id="personal-sandbox", actor="account:member", raw_days=1, route_days=1
            )
        )
        db.flush()
        assert purge(db, "personal-sandbox", now=0).get("deletedSamples") == 0
        kept = db.scalar(select(Preference).where(Preference.actor == "account:member"))
        assert kept.raw_days == 1  # their own choice is stored, but does not drive the workspace


def test_expired_trips_lose_event_and_parked_coordinates():
    from yazzy.infrastructure.models import Trip
    from yazzy.retention import purge

    with transaction("personal-sandbox") as db:
        car = db.scalar(select(Vehicle).where(Vehicle.tenant_id == "personal-sandbox"))
        car.profile = {"vin": "x", "parked": {"latitude": 42.5, "longitude": 27.4, "at": 100.0}}
        db.add(
            Trip(
                tenant_id="personal-sandbox",
                vehicle_id=car.id,
                device_id="d",
                session_id="s",
                origin="REAL",
                start_at=100.0,
                end_at=200.0,
                detected_at=200.0,
                status="CLOSED",
                metrics={
                    "distanceKm": 5,
                    "route": [{"latitude": 42.5, "longitude": 27.4, "time": 100}],
                    "drivingEvents": [
                        {"type": "HARD_BRAKING", "time": 150, "latitude": 42.5, "longitude": 27.4}
                    ],
                },
            )
        )
        db.flush()
        purge(db, "personal-sandbox", now=100.0 + 91 * 86400)
        trip = db.scalar(select(Trip).where(Trip.vehicle_id == car.id))
        assert trip.metrics["distanceKm"] == 5 and trip.metrics["route"] == []
        assert trip.metrics["drivingEvents"][0]["latitude"] is None
        assert "27.4" not in str(trip.metrics)
        assert car.profile["parked"] is None and car.profile["vin"] == "x"


def _login(c, email, password):
    return c.post("/api/v1/auth/login", json={"email": email, "password": password})


def test_a_failing_account_or_address_does_not_lock_everyone_out(monkeypatch):
    from fastapi.testclient import TestClient

    from yazzy.api import accounts, main

    monkeypatch.setattr(accounts.time, "sleep", lambda _s: None)
    main._failures.clear()
    with TestClient(app_for_tests()) as c:
        for email in ("a@example.com", "b@example.com"):
            assert (
                c.post(
                    "/api/v1/auth/register", json={"email": email, "password": "correct horse"}
                ).status_code
                == 201
            )
        # Someone hammers account A from many addresses (the proxy header can be forged).
        for i in range(main.FAILURES_OVERALL + 5):
            main.login_failed(f"203.0.113.{i}", "a@example.com")
        # Account B still signs in, and the shared access password has its own, separate counter.
        assert _login(c, "b@example.com", "correct horse").status_code == 200
        assert main.login_locked("198.51.100.1") == 0
        # Enough failures against A, from anywhere, do lock A.
        for i in range(main.FAILURES_PER_ACCOUNT):
            main.login_failed(f"192.0.2.{i}", "a@example.com")
        assert main.login_locked("198.51.100.1", "a@example.com") > 0
        assert main.login_locked("198.51.100.1", "b@example.com") == 0
    main._failures.clear()


def app_for_tests():
    from yazzy.api.main import app

    return app


def test_password_accounts_can_be_switched_off(monkeypatch):
    import dataclasses

    from fastapi.testclient import TestClient

    from yazzy.api import main
    from yazzy.modules.identity import policy

    with TestClient(app_for_tests()) as c:
        made = c.post(
            "/api/v1/auth/register", json={"email": "p@example.com", "password": "correct horse"}
        )
        token = made.json()["token"]
        assert (
            c.get("/api/v1/vehicles", headers={"Authorization": f"Bearer {token}"}).status_code
            == 200
        )
        off = dataclasses.replace(main.settings, password_accounts="false")
        monkeypatch.setattr(main, "settings", off)
        monkeypatch.setattr(policy, "settings", off)
        from yazzy.api import accounts

        monkeypatch.setattr(accounts, "settings", off)
        assert c.get("/api/v1/auth/config").json()["accountsEnabled"] is False
        assert _login(c, "p@example.com", "correct horse").status_code == 404
        assert (
            c.post(
                "/api/v1/auth/register",
                json={"email": "q@example.com", "password": "correct horse"},
            ).status_code
            == 404
        )
        # A token issued earlier stops working too.
        assert (
            c.get("/api/v1/vehicles", headers={"Authorization": f"Bearer {token}"}).status_code
            == 401
        )


def test_production_defaults_to_oidc_only():
    import dataclasses

    from yazzy.config import settings

    assert (
        dataclasses.replace(
            settings, environment="production", password_accounts=""
        ).accounts_enabled
        is False
    )
    assert dataclasses.replace(
        settings, environment="production", password_accounts="true"
    ).accounts_enabled
    assert dataclasses.replace(
        settings, environment="staging", password_accounts=""
    ).accounts_enabled


def test_sessions_renew_while_used_and_can_all_be_revoked():
    import time as clock

    from fastapi.testclient import TestClient

    from yazzy.infrastructure.models import LoginSession
    from yazzy.modules.identity.policy import ACCOUNT_TOKEN_SECONDS, digest

    with TestClient(app_for_tests()) as c:
        made = c.post(
            "/api/v1/auth/register", json={"email": "r@example.com", "password": "correct horse"}
        ).json()
        token = made["token"]
        headers = {"Authorization": f"Bearer {token}"}
        second = _login(c, "r@example.com", "correct horse").json()["token"]
        with transaction() as db:
            row = db.get(LoginSession, digest(token))
            assert row.expires_at - clock.time() <= ACCOUNT_TOKEN_SECONDS + 5  # a month, not six
            row.expires_at = clock.time() + 3 * 86400  # nearly over
        assert c.get("/api/v1/vehicles", headers=headers).status_code == 200
        with transaction() as db:
            assert db.get(LoginSession, digest(token)).expires_at - clock.time() > 25 * 86400
        # Sign out everywhere ends the other sign-in as well.
        assert c.post("/api/v1/auth/sign-out-all", headers=headers).status_code == 200
        for t in (token, second):
            assert (
                c.get("/api/v1/vehicles", headers={"Authorization": f"Bearer {t}"}).status_code
                == 401
            )
