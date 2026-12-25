import time
from datetime import datetime, timezone

import pytest

from yazzy.infrastructure.db import transaction
from yazzy.infrastructure.models import Assignment, Trip
from yazzy.workers.runner import drain


@pytest.fixture
def fuel_data(client):
    tenant = client.get("/api/v1/auth/me").json()["tenantId"]
    day = 86400
    now = time.time()
    start = now - 10 * day

    def vehicle(name, **extra):
        response = client.post("/api/v1/vehicles", json={"name": name, **extra})
        assert response.status_code == 201, response.text
        return response.json()["id"]

    def purchase(car, at, odometer, litres, total, full=True, currency="EUR"):
        response = client.post(
            f"/api/v1/vehicles/{car}/fuel-entries",
            json={
                "litres": litres,
                "totalPaid": total,
                "currency": currency,
                "fullTank": full,
                "odometerKm": odometer,
                "observedAt": at,
                "idempotencyKey": f"receipt-{car}-{int(at)}",
            },
        )
        assert response.status_code == 201, response.text

    def trip(car, at, distance, fuel=None, method=None, coverage=1, status="CLOSED", density=None):
        with transaction(tenant) as db:
            row = Trip(
                tenant_id=tenant,
                vehicle_id=car,
                device_id="collector",
                session_id="drive",
                start_at=at,
                end_at=at + 3600,
                detected_at=at + 3600,
                origin="REAL",
                status=status,
                metrics={
                    "distanceKm": distance,
                    "fuelLitres": fuel,
                    "fuelMethod": method,
                    "fuelCoverage": coverage if fuel is not None else 0,
                    "speedDensityLitresPerLitre": density,
                    "speedDensityCoverage": coverage if density is not None else 0,
                    "distanceCoverage": 1,
                    "durationSeconds": 3600,
                    "coveredDistanceSeconds": 3600,
                    "coveredFuelSeconds": coverage * 3600 if fuel is not None else 0,
                    "idleEngineSeconds": 0,
                    "idleFuelLitres": None,
                },
            )
            db.add(row)
            db.flush()
            return row.id

    def detail(trip_id):
        response = client.get(f"/api/v1/trips/{trip_id}")
        assert response.status_code == 200, response.text
        return response.json()

    def calibration(car):
        response = client.get(f"/api/v1/vehicles/{car}/fuel-calibration")
        assert response.status_code == 200, response.text
        return response.json()

    return start, day, vehicle, purchase, trip, detail, calibration


def test_closed_tanks_calibrate_only_airflow_and_use_the_trip_time_price(client, fuel_data):
    start, day, vehicle, purchase, trip, detail, calibration = fuel_data
    car = vehicle("Jazz")
    purchase(car, start, 1000, 50, 100)
    purchase(car, start + 3 * day, 1170, 10, 30, False, "BGN")
    purchase(car, start + 7 * day, 1400, 40, 88)
    early = trip(car, start + day, 100, 10, "MAF_ESTIMATE_PETROL")
    measured = trip(car, start + 2 * day, 100, 10, "ECU_RATE")
    later = trip(car, start + 4 * day, 200, 20, "MAF_ESTIMATE_PETROL")
    station = trip(car, start + 8 * day, 0, 0.6, "VALIDATED_COUNTER", status="STATIONARY")
    result = detail(early)
    estimate = result["fuelEstimate"]
    assert result["metrics"]["fuelLitres"] == 10
    assert estimate["source"] == "CALIBRATED_MAF"
    assert estimate["calibration"]["mafFactor"] == pytest.approx(4 / 3)
    assert estimate["calibration"]["litresPer100Km"] == 12.5
    assert estimate["price"] == {
        "perLitre": 2,
        "currency": "EUR",
        "observedAt": start,
        "method": "LATEST_PURCHASE_AT_TRIP_START",
    }
    assert estimate["cost"] == pytest.approx(80 / 3)
    second = detail(later)["fuelEstimate"]
    assert second["price"]["currency"] == "BGN" and second["price"]["perLitre"] == 3
    assert second["cost"] == pytest.approx(80)
    direct = detail(measured)["fuelEstimate"]
    assert (
        direct["source"] == "ECU_RATE" and direct["litres"] == 10 and direct["calibration"] is None
    )
    stationary = detail(station)["fuelEstimate"]
    assert stationary["cost"] == pytest.approx(1.32) and stationary["litresPer100Km"] is None
    assert calibration(car) == estimate["calibration"]
    rows = client.get(f"/api/v1/vehicles/{car}/trips").json()
    assert next(row for row in rows if row["id"] == early)["fuelEstimate"] == estimate
    report = client.get(f"/api/v1/vehicles/{car}/fuel-report").json()
    assert report["purchasedLitres"] == 100
    assert report["tankIntervals"][0]["litresPer100Km"] == 12.5


def test_vehicle_distance_fallback_abstains_without_references_and_keeps_currencies_separate(
    fuel_data,
):
    start, day, vehicle, purchase, trip, detail, calibration = fuel_data
    jazz = vehicle("Jazz")
    diesel = vehicle("Diesel", fuelType="DIESEL")
    electric = vehicle("EV", fuelType="ELECTRIC", powertrain="EV")
    for car, litres, price, currency in [
        (jazz, 32, 64, "EUR"),
        (diesel, 48, 144, "BGN"),
        (electric, 42, 84, "EUR"),
    ]:
        purchase(car, start, 1000, 30, 60)
        purchase(car, start + 4 * day, 1400, litres, price, currency=currency)
    for car, used, cost, currency in [(jazz, 4, 8, "EUR"), (diesel, 6, 18, "BGN")]:
        result = detail(trip(car, start + 6 * day, 50))["fuelEstimate"]
        assert result["source"] == "TANK_TO_TANK_DISTANCE"
        assert result["litres"] == used and result["cost"] == cost
        assert result["price"]["currency"] == currency
        assert result["calibration"]["mafIntervalCount"] == 0
    assert detail(trip(electric, start + 6 * day, 50))["fuelEstimate"] is None
    assert calibration(electric) is None
    prior = detail(trip(jazz, start - day, 50, 2, "ECU_RATE"))["fuelEstimate"]
    assert prior["litres"] == 2 and prior["price"] is None and prior["cost"] is None
    driving = detail(trip(jazz, start + 8 * day, 50, 4, "ECU_RATE", status="ACTIVE"))[
        "fuelEstimate"
    ]
    assert driving["cost"] is None


def test_incomplete_or_inconsistent_tanks_do_not_fit_an_airflow_factor(fuel_data):
    start, day, vehicle, purchase, trip, detail, calibration = fuel_data
    car = vehicle("Partial history")
    purchase(car, start, 1000, 33, 66)
    purchase(car, start + 4 * day, 1400, 36, 90)
    reading = trip(car, start + day, 40, 3, "MAF_ESTIMATE_PETROL")
    estimate = detail(reading)["fuelEstimate"]
    assert estimate["source"] == "MAF_ESTIMATE_PETROL" and estimate["cost"] == 6
    assert calibration(car)["mafFactor"] is None

    reset = vehicle("Odometer reset")
    purchase(reset, start, 1000, 33, 66)
    purchase(reset, start + day, 900, 12, 24, False)
    purchase(reset, start + 4 * day, 1420, 36, 90)
    assert calibration(reset) is None
    assert (
        detail(trip(reset, start + 6 * day, 45, 2, "ECU_RATE", coverage=0.25))["fuelEstimate"][
            "cost"
        ]
        is None
    )

    old = vehicle("Old receipt")
    purchase(old, start - 100 * day, 1000, 30, 60)
    estimate = detail(trip(old, start, 30, 2, "ECU_RATE"))["fuelEstimate"]
    assert estimate["litres"] == 2 and estimate["price"] is None and estimate["cost"] is None


def test_tank_average_is_distance_weighted_and_access_is_vehicle_scoped(fuel_data, fleet_client):
    start, day, vehicle, purchase, trip, detail, calibration = fuel_data
    car = vehicle("Weighted tanks")
    purchase(car, start, 1000, 30, 60)
    purchase(car, start + 2 * day, 1200, 20, 40)
    purchase(car, start + 5 * day, 2000, 48, 96)
    estimate_id = trip(car, start + 6 * day, 50)
    estimate = detail(estimate_id)["fuelEstimate"]
    assert estimate["calibration"]["intervalCount"] == 2
    assert estimate["calibration"]["distanceKm"] == 1000
    assert estimate["litres"] == pytest.approx(3.4)
    assert estimate["cost"] == pytest.approx(6.8)
    assert calibration(car)["litresPer100Km"] == pytest.approx(6.8)
    covered = detail(trip(car, start + 7 * day, 100, 8, "ECU_RATE", coverage=0.95))["fuelEstimate"]
    assert covered["cost"] == 16
    assert covered["litresPer100Km"] == pytest.approx(8 / 0.95)
    assert fleet_client.get(f"/api/v1/trips/{estimate_id}").status_code == 404
    assert fleet_client.get(f"/api/v1/vehicles/{car}/fuel-calibration").status_code == 404


@pytest.mark.parametrize("platform", ["IOS", "ANDROID"])
def test_pressure_only_recording_and_trip_log_recalibrate_all_views(
    client, enrolled, fleet_client, platform
):
    car, device = enrolled
    vehicle_path = f"/api/v1/vehicles/{car['id']}"
    start = device["validFrom"] - 600
    with transaction(car["tenantId"]) as db:
        db.get(Assignment, device["assignmentId"]).valid_from = start - 1

    def record(session, at, map_kpa, direct=None):
        samples = []
        readings = [
            ("VEHICLE_SPEED", 60, "km/h"),
            ("ENGINE_RPM", 2400, "rpm"),
            ("INTAKE_PRESSURE", map_kpa, "kPa"),
            ("INTAKE_TEMP", 25, "degC"),
        ]
        if direct:
            readings.append(("FUEL_RATE", direct, "L/h"))
        for i in range(0, 121, 3):
            for signal, value, unit in readings:
                samples.append((at + i, signal, value, unit))
        samples.append((at + 120.5, "USER_STOP", 1, "bool"))
        response = client.post(
            "/api/v1/telemetry/batches",
            headers={"Authorization": "Device " + device["deviceToken"]},
            json={
                "batchId": session,
                "deviceId": device["deviceId"],
                "assignmentId": device["assignmentId"],
                "sessionId": session,
                "sequenceStart": 0,
                "source": "MOBILE_OBD",
                "platform": platform,
                "samples": [
                    {
                        "sequence": i,
                        "signal": signal,
                        "value": value,
                        "unit": unit,
                        "observedAt": datetime.fromtimestamp(t, timezone.utc).isoformat(),
                    }
                    for i, (t, signal, value, unit) in enumerate(samples)
                ],
            },
        )
        assert response.status_code == 202, response.text

    record("pressure-first", start, 45)
    record("pressure-second", start + 140, 60)
    record("direct", start + 280, 50, direct=4)
    drain()

    def trips():
        response = client.get(f"{vehicle_path}/trips?completed=true")
        assert response.status_code == 200, response.text
        return {row["sessionId"]: row for row in response.json()}

    rows = trips()
    first, later = rows["pressure-first"], rows["pressure-second"]
    assert first["calculationVersion"] == "trip-fuel-v3"
    assert first["fuelEstimate"]["litres"] is None
    assert (
        client.patch(
            vehicle_path,
            json={
                "version": car["version"],
                "engineDisplacementCc": 1339,
            },
        ).status_code
        == 200
    )
    rows = trips()
    initial = rows["pressure-first"]["fuelEstimate"]
    assert initial["source"] == "SPEED_DENSITY_PETROL"
    expected_air = 45 * 2400 * 0.85 * 1.339 / (120 * 0.28705 * 298.15)
    assert initial["litres"] == pytest.approx(expected_air * 120 / (14.7 * 745))
    assert rows["direct"]["fuelEstimate"]["source"] == "ECU_RATE"

    path = f"/api/v1/trips/{first['id']}/fuel-log"
    measured = initial["litres"] * 1.2
    bounds = {"startAt": first["startAt"], "endAt": first["endAt"]}
    body = {**bounds, "litres": measured}
    assert fleet_client.put(path, json=body).status_code == 404
    assert client.put(path, json={**body, "endAt": first["endAt"] - 5}).status_code == 409
    for _ in range(2):
        response = client.put(path, json=body)
        assert response.status_code == 200, response.text
        assert response.json()["fuelEstimate"]["source"] == "TRIP_LOG"
        assert response.json()["fuelEstimate"]["litres"] == measured
    later_path = f"/api/v1/trips/{later['id']}"
    est = client.get(later_path).json()["fuelEstimate"]
    assert est["source"] == "CALIBRATED_SPEED_DENSITY"
    assert est["calibrationTripCount"] == 1
    assert est["litres"] == pytest.approx(measured * initial["coverage"] * 60 / 45)
    assert trips()["pressure-second"]["fuelEstimate"] == est
    report = client.get(f"{vehicle_path}/fuel-report").json()
    assert report["includesEstimates"]
    assert report["fuelLitres"] == pytest.approx(measured + est["litres"] + 4 * 120 / 3600)
    assert report["litresPer100Km"] > 0

    assert client.put(path, json={**body, "litres": measured * 0.9}).status_code == 200
    assert client.get(later_path).json()["fuelEstimate"]["litres"] == pytest.approx(
        est["litres"] * 0.9
    )
    assert client.delete(path).status_code == 204
    assert client.delete(path).status_code == 204
    assert client.get(later_path).json()["fuelEstimate"]["source"] == "SPEED_DENSITY_PETROL"


def test_trip_log_distance_fallback_and_changed_bounds(client, fuel_data):
    start, day, vehicle, _purchase, trip, detail, _calibration = fuel_data
    car = vehicle("Sparse OBD")
    trained = trip(car, start + day, 100)
    other = trip(car, start + 2 * day, 50)
    direct = trip(car, start + 3 * day, 100, 8, "ECU_RATE")
    for trip_id in (trained, direct):
        rec = detail(trip_id)
        response = client.put(
            f"/api/v1/trips/{trip_id}/fuel-log",
            json={
                "startAt": rec["startAt"],
                "endAt": rec["endAt"],
                "litres": 6,
            },
        )
        assert response.status_code == 200, response.text
    assert detail(direct)["fuelEstimate"]["litres"] == 8
    assert detail(other)["fuelEstimate"]["source"] == "TRIP_LOG_DISTANCE"
    assert detail(other)["fuelEstimate"]["litres"] == 3
    assert detail(other)["fuelEstimate"]["calibrationTripCount"] == 2
    tenant = client.get("/api/v1/auth/me").json()["tenantId"]
    with transaction(tenant) as db:
        db.get(Trip, trained).end_at -= 60
    assert detail(trained)["fuelEstimate"]["loggedLitres"] is None
    assert detail(other)["fuelEstimate"]["calibrationTripCount"] == 1


def test_full_tank_can_calibrate_pressure_model_without_entered_displacement(fuel_data):
    start, day, vehicle, purchase, trip, detail, calibration = fuel_data
    car = vehicle("Pressure-only petrol")
    purchase(car, start, 1000, 30, 60)
    trip(car, start + day, 180, density=10)
    trip(car, start + 2 * day, 20, 2, "ECU_RATE")
    purchase(car, start + 4 * day, 1200, 15, 30)
    result = detail(trip(car, start + 5 * day, 50, density=2.5))["fuelEstimate"]
    assert result["source"] == "CALIBRATED_SPEED_DENSITY"
    assert result["litres"] == pytest.approx((15 - 2) / 10 * 2.5)
    assert result["calibration"]["speedDensityIntervalCount"] == 1
    assert calibration(car)["speedDensityIntervalCount"] == 1
