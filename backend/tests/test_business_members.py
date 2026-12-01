import time
from datetime import datetime, timezone

from sqlalchemy import select
from test_accounts import bearer, register
from test_api import upload

from yazzy.infrastructure.db import transaction
from yazzy.infrastructure.models import BusinessInvitation
from yazzy.modules.identity.policy import digest

AUTH = "/api/v1/auth"
BUSINESS = "/api/v1/business"
VEHICLES = "/api/v1/vehicles"
DEVICES = "/api/v1/devices"
PASSWORD = "correct horse"


def owner(client, email="owner@example.com"):
    result = register(client, email=email, name="Owner")
    assert result.status_code == 201, result.text
    return bearer(result.json()["token"]), result.json()["tenantId"]


def vehicle(client, headers, name, category="BUSINESS"):
    result = client.post(VEHICLES, headers=headers, json={"name": name, "category": category})
    assert result.status_code == 201, result.text
    return result.json()["id"]


def issue(client, headers, email, role="DRIVER"):
    result = client.post(
        BUSINESS + "/invitations", headers=headers, json={"email": email, "role": role}
    )
    assert result.status_code == 201, result.text
    return result.json()


def accept(client, invite, *, email=None, password=PASSWORD):
    return client.post(
        AUTH + "/invitations/accept",
        json={
            "code": invite["code"],
            "email": email or invite["email"],
            "password": password,
        },
    )


def members(client, headers):
    result = client.get(BUSINESS + "/members", headers=headers)
    assert result.status_code == 200, result.text
    return result.json()


def test_invitation_expiry_rotation_revocation_and_existing_account_workspace_switch(client):
    admin, business_id = owner(client)
    personal, personal_id = owner(client, "driver@example.com")
    first = issue(client, admin, " DRIVER@EXAMPLE.COM ")
    second = issue(client, admin, "driver@example.com")
    assert first["code"] != second["code"]
    assert accept(client, first).status_code == 404
    assert accept(client, second, email="other@example.com").status_code == 404
    assert accept(client, second, password="incorrect").status_code == 401
    assert all("code" not in item for item in members(client, admin)["invitations"])
    with transaction() as db:
        row = db.scalar(select(BusinessInvitation).where(BusinessInvitation.id == second["id"]))
        assert row.token_hash == digest(second["code"])
        row.expires_at = time.time() - 1
    assert accept(client, second).status_code == 404
    cancelled = issue(client, admin, "driver@example.com")
    assert client.delete(BUSINESS + "/invitations/" + cancelled["id"], headers=admin).is_success
    assert accept(client, cancelled).status_code == 404
    final = issue(client, admin, "driver@example.com")
    joined = accept(client, final)
    assert joined.status_code == 200, joined.text
    assert joined.json()["tenantId"] == business_id
    assert joined.json()["role"] == "DRIVER"
    assert accept(client, final).status_code == 404
    joined_headers = bearer(joined.json()["token"])
    available = client.get(AUTH + "/workspaces", headers=joined_headers).json()
    assert {workspace["tenantId"]: workspace["current"] for workspace in available} == {
        personal_id: False,
        business_id: True,
    }
    login = client.post(AUTH + "/login", json={"email": final["email"], "password": PASSWORD})
    assert login.json()["tenantId"] == personal_id
    switched = client.post(
        AUTH + "/workspaces/select", json={"tenantId": business_id}, headers=personal
    )
    assert switched.json()["tenantId"] == business_id
    assert switched.json()["account"]["id"] == joined.json()["account"]["id"]
    assert (
        client.post(
            AUTH + "/workspaces/select", json={"tenantId": personal_id}, headers=admin
        ).status_code
        == 404
    )


def test_driver_assignments_role_changes_and_removed_sessions(client):
    admin, workspace_id = owner(client)
    outsider, _ = owner(client, "outsider@example.com")
    personal_id = vehicle(client, admin, "Family car", "PERSONAL")
    van = vehicle(client, admin, "Van")
    truck = vehicle(client, admin, "Truck")
    other = vehicle(client, outsider, "Outside")
    invitation = issue(client, admin, "new-driver@example.com")
    joined = accept(client, invitation)
    assert joined.status_code == 200, joined.text
    headers = bearer(joined.json()["token"])
    assert client.get(VEHICLES, headers=headers).json() == []
    assert client.get(BUSINESS + "/members", headers=headers).status_code == 403
    assert client.get(BUSINESS + "/devices", headers=headers).status_code == 403
    member = next(m for m in members(client, admin)["members"] if m["email"] == invitation["email"])
    path = BUSINESS + "/members/" + member["id"]
    assert client.patch(path, headers=outsider, json={"role": "FLEET_MANAGER"}).status_code == 404
    for invalid in [personal_id, other]:
        assert client.patch(path, headers=admin, json={"vehicleIds": [invalid]}).status_code == 404
    assert client.patch(path, headers=admin, json={"vehicleIds": [van]}).is_success
    assert [v["id"] for v in client.get(VEHICLES, headers=headers).json()] == [van]
    assert client.get(f"{VEHICLES}/{truck}/trips", headers=headers).status_code == 404
    assert [
        v["id"] for v in client.get(BUSINESS + "/dashboard", headers=headers).json()["cars"]
    ] == [van]
    assert client.patch(path, headers=admin, json={"role": "FLEET_MANAGER"}).is_success
    assert {v["id"] for v in client.get(VEHICLES, headers=headers).json()} == {van, truck}
    assert not members(client, headers)["canInvite"]
    assert client.get("/api/v1/audit", headers=headers).status_code == 403
    assert (
        client.get(f"/api/v1/organisations/{workspace_id}/events", headers=headers).status_code
        == 403
    )
    assert (
        client.post(
            BUSINESS + "/invitations",
            headers=headers,
            json={"email": "other@example.com", "role": "DRIVER"},
        ).status_code
        == 403
    )
    assert client.patch(path, headers=admin, json={"role": "DRIVER"}).is_success
    assert client.get(VEHICLES, headers=headers).json() == []
    login = client.post(AUTH + "/login", json={"email": invitation["email"], "password": PASSWORD})
    assert login.json()["tenantId"] == workspace_id
    assert client.delete(path, headers=admin).is_success
    assert client.get(VEHICLES, headers=headers).status_code == 401
    assert accept(client, issue(client, admin, invitation["email"])).is_success
    assert client.get(VEHICLES, headers=headers).status_code == 401
    owner_member = next(m for m in members(client, admin)["members"] if m["role"] == "OWNER")
    assert (
        client.delete(BUSINESS + "/members/" + owner_member["id"], headers=admin).status_code == 403
    )


def test_manager_can_assign_drivers_and_move_recorders_without_moving_old_readings(client):
    admin, _ = owner(client)
    other, _ = owner(client, "other-owner@example.com")
    start = vehicle(client, admin, "Start")
    target = vehicle(client, admin, "Target")
    occupied = vehicle(client, admin, "Occupied")
    personal = vehicle(client, admin, "Personal", "PERSONAL")
    stranger = vehicle(client, other, "Foreign")
    manager = bearer(
        accept(client, issue(client, admin, "manager@example.com", "FLEET_MANAGER")).json()["token"]
    )
    driver = bearer(accept(client, issue(client, admin, "driver@example.com")).json()["token"])
    member = members(client, manager)["members"][0]
    path = BUSINESS + "/members/" + member["id"]
    assert client.patch(path, headers=manager, json={"role": "FLEET_MANAGER"}).status_code == 403
    assert client.patch(path, headers=manager, json={"vehicleIds": [target]}).is_success

    def enrol(vehicle_id):
        result = client.post(DEVICES + "/enrolments", headers=admin, json={"vehicleId": vehicle_id})
        assert result.status_code == 201, result.text
        return result.json()

    device = enrol(start)
    enrol(occupied)
    private_device = enrol(personal)
    change = BUSINESS + "/devices/" + device["deviceId"] + "/assignment"
    assert client.put(change, headers=other, json={"vehicleId": stranger}).status_code == 404
    assert client.put(change, headers=driver, json={"vehicleId": target}).status_code == 403
    assert client.put(change, headers=manager, json={"vehicleId": personal}).status_code == 404
    assert client.put(change, headers=manager, json={"vehicleId": occupied}).status_code == 409
    assert (
        client.post(
            DEVICES + "/enrolments",
            headers=manager,
            json={"vehicleId": start, "replaceExisting": False},
        ).status_code
        == 409
    )
    inventory = client.get(BUSINESS + "/devices", headers=manager).json()
    assert device["deviceId"] in {d["id"] for d in inventory}
    assert private_device["deviceId"] not in {d["id"] for d in inventory}
    assert client.get(DEVICES, headers=manager).status_code == 403
    old_time = time.time()
    moved = client.put(change, headers=manager, json={"vehicleId": target})
    assert moved.status_code == 200 and moved.json()["vehicleId"] == target, moved.text
    lookup = f"{VEHICLES}/{target}/recorder-assignment"
    current = client.get(lookup, headers=driver).json()["assignment"]
    assert (
        current["deviceId"] == device["deviceId"]
        and current["assignmentId"] != device["assignmentId"]
    )
    assert client.get(f"{VEHICLES}/{start}/recorder-assignment", headers=driver).status_code == 404
    assert client.put(change, headers=manager, json={"vehicleId": target}).is_success
    assert client.get(lookup, headers=driver).json()["assignment"] == current

    def batch(assignment_id, batch_id, read_at, speed):
        return {
            "schemaVersion": 1,
            "batchId": batch_id,
            "deviceId": device["deviceId"],
            "assignmentId": assignment_id,
            "sessionId": batch_id,
            "sequenceStart": 0,
            "source": "MOBILE_OBD",
            "platform": "ANDROID",
            "samples": [
                {
                    "sequence": 0,
                    "observedAt": datetime.fromtimestamp(read_at, timezone.utc).isoformat(),
                    "signal": "VEHICLE_SPEED",
                    "value": speed,
                    "unit": "km/h",
                }
            ],
        }

    assert (
        upload(
            client, device, batch(device["assignmentId"], "old-reading", old_time, 30)
        ).status_code
        == 202
    )
    assert (
        upload(
            client, device, batch(current["assignmentId"], "new-reading", time.time(), 45)
        ).status_code
        == 202
    )
    stale = upload(client, device, batch(device["assignmentId"], "stale-reading", time.time(), 80))
    assert stale.status_code == 202 and stale.json()["rejected"] == {"OUTSIDE_ASSIGNMENT": 1}
    old = client.get(f"{VEHICLES}/{start}/telemetry?signal=VEHICLE_SPEED", headers=admin).json()
    new = client.get(f"{VEHICLES}/{target}/telemetry?signal=VEHICLE_SPEED", headers=admin).json()
    assert [point["value"] for point in old["points"]] == [30]
    assert [point["value"] for point in new["points"]] == [45]
    assert client.put(change, headers=manager, json={"vehicleId": None}).is_success
    assert client.get(lookup, headers=driver).json()["assignment"] is None
    assert (
        next(
            d
            for d in client.get(BUSINESS + "/devices", headers=manager).json()
            if d["id"] == device["deviceId"]
        )["vehicleId"]
        is None
    )
