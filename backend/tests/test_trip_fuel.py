import time

import pytest

from yazzy.infrastructure.db import transaction
from yazzy.infrastructure.models import Trip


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

    def trip(car, at, distance, fuel=None, method=None, coverage=1, status="CLOSED"):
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
