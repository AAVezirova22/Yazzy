"""Per-vehicle receipt prices and full-to-full fuel references. Raw trip readings stay intact."""

from bisect import bisect_right
from dataclasses import dataclass
from math import isfinite

from sqlalchemy import or_, select

from yazzy.infrastructure.models import FuelEntry, Trip, Vehicle
from yazzy.modules.trips.domain import EFFICIENCY_COVERAGE

DAY = 86400
PRICE_MAX_AGE = 90 * DAY
TANK_MAX_AGE = 365 * DAY
TANK_COUNT = 3
MIN_TANK_KM = 100
TANK_MATCH_COVERAGE = 0.95
MEASURED = {"ECU_RATE", "VALIDATED_COUNTER"}
MAF = "MAF_ESTIMATE_PETROL"
RAW_METHODS = MEASURED | {MAF}


@dataclass(frozen=True)
class Tank:
    start: float
    end: float
    distance: float
    litres: float

    @property
    def rate(self):
        return 100 * self.litres / self.distance

    @property
    def qualifies(self):
        # Short intervals amplify fill-level/odometer error. Broad bounds include low-use hybrids.
        return self.distance >= MIN_TANK_KM and 0.1 <= self.rate <= 50

    def relevant(self, start, end):
        return start - TANK_MAX_AGE <= self.end <= start or (
            self.start <= start and end <= self.end
        )


def full_tanks(entries):
    """Count partial fills and the closing fill. The opening receipt fills fuel used previously."""
    tanks = []
    opening = previous = None
    purchased = 0.0
    for entry in entries:
        if previous is not None and entry.odometer_km < previous.odometer_km:
            opening, purchased = None, 0.0
        previous = entry
        purchased += entry.litres
        if entry.full_tank:
            if (
                opening is not None
                and entry.observed_at > opening.observed_at
                and entry.odometer_km > opening.odometer_km
            ):
                tanks.append(
                    Tank(
                        opening.observed_at,
                        entry.observed_at,
                        entry.odometer_km - opening.odometer_km,
                        purchased,
                    )
                )
            opening, purchased = entry, 0.0
    return tanks


@dataclass(frozen=True)
class TripFuel:
    start: float
    end: float | None
    method: str | None
    litres: float | None
    distance: float | None
    fuel_coverage: float
    distance_coverage: float
    status: str

    @classmethod
    def from_trip(cls, trip):
        m = trip.metrics or {}
        return cls(
            trip.start_at,
            trip.end_at,
            m.get("fuelMethod"),
            m.get("fuelLitres"),
            m.get("distanceKm"),
            m.get("fuelCoverage") or 0,
            m.get("distanceCoverage") or 0,
            trip.status,
        )


def match_maf(tank, trips):
    """Compare a tank with its recorded drives, preserving ECU-measured litres in mixed intervals."""
    recorded = measured = estimated = 0.0
    previous_end = tank.start
    for trip in trips:
        if trip.start >= tank.end:
            break
        if trip.end is not None and trip.end <= tank.start:
            continue
        if (
            trip.end is None
            or trip.status in {"ACTIVE", "PAUSED"}
            or trip.start < previous_end
            or trip.end > tank.end
            or trip.litres is None
            or trip.distance is None
            or min(trip.fuel_coverage or 0, trip.distance_coverage or 0) < TANK_MATCH_COVERAGE
            or trip.method not in RAW_METHODS
        ):
            return None
        previous_end = trip.end
        recorded += trip.distance
        if trip.method in MEASURED:
            measured += trip.litres
        else:
            estimated += trip.litres
    if (
        not TANK_MATCH_COVERAGE <= recorded / tank.distance <= 2 - TANK_MATCH_COVERAGE
        or not estimated
    ):
        return None
    # Compare like distance when the odometer and telemetry differ slightly.
    reference = tank.litres * recorded / tank.distance - measured
    if 0.5 <= reference / estimated <= 1.5:
        return reference, estimated
    return None


class FuelHistory:
    def __init__(self, receipts, tanks, matches):
        self.receipts = receipts
        self.purchase_times = [entry.observed_at for entry in receipts]
        self.tanks = tanks
        self.matches = matches

    def reference(self, start, end):
        tanks = [tank for tank in self.tanks if tank.relevant(start, end)][-TANK_COUNT:]
        if not tanks:
            return None
        # Any recent matched tanks can correct MAF even if the latest full tank lacks trip telemetry.
        matches = [
            self.matches[tank]
            for tank in self.tanks
            if tank in self.matches and tank.relevant(start, end)
        ][-TANK_COUNT:]
        distance = sum(tank.distance for tank in tanks)
        return {
            "fromAt": tanks[0].start,
            "toAt": tanks[-1].end,
            "distanceKm": distance,
            "litresPer100Km": 100 * sum(tank.litres for tank in tanks) / distance,
            "intervalCount": len(tanks),
            "mafIntervalCount": len(matches),
            "mafFactor": sum(actual for actual, _ in matches) / sum(raw for _, raw in matches)
            if matches
            else None,
        }

    def estimate(self, trip):
        price = self.price_at(trip.start)
        fuel = rate = source = evidence = None
        if trip.end is not None and trip.status not in {"ACTIVE", "PAUSED"}:
            well_covered_distance = (
                trip.distance is not None and trip.distance_coverage >= EFFICIENCY_COVERAGE
            )
            adequate_fuel = trip.litres is not None and trip.fuel_coverage >= EFFICIENCY_COVERAGE
            if adequate_fuel and trip.method in MEASURED:
                fuel, source = trip.litres, trip.method
            elif adequate_fuel and trip.method == MAF:
                evidence = self.reference(trip.start, trip.end)
                factor = evidence["mafFactor"] if evidence else None
                fuel, source = (
                    (trip.litres * factor, "CALIBRATED_MAF") if factor else (trip.litres, MAF)
                )
            elif well_covered_distance and trip.distance >= 0.1:
                evidence = self.reference(trip.start, trip.end)
                if evidence:
                    fuel, source = (
                        trip.distance * evidence["litresPer100Km"] / 100,
                        "TANK_TO_TANK_DISTANCE",
                    )
            if fuel is not None and well_covered_distance and trip.distance >= 0.1:
                rate = 100 * fuel / trip.distance
                if source != "TANK_TO_TANK_DISTANCE":
                    rate *= trip.distance_coverage / trip.fuel_coverage
        cost = fuel * price["perLitre"] if fuel is not None and price else None
        return {
            "litres": fuel,
            "litresPer100Km": rate,
            "source": source,
            "calibration": evidence
            if source in {"CALIBRATED_MAF", "TANK_TO_TANK_DISTANCE"}
            else None,
            "price": price,
            "cost": cost if cost is not None and isfinite(cost) else None,
        }

    def price_at(self, start):
        index = bisect_right(self.purchase_times, start) - 1
        if index < 0 or start - self.purchase_times[index] > PRICE_MAX_AGE:
            return None
        entry = self.receipts[index]
        if entry.litres <= 0:
            return None
        # Receipt currency is carried through unchanged; estimates from different currencies never mix.
        unit = entry.total_paid / entry.litres
        if isfinite(unit):
            return {
                "method": "LATEST_PURCHASE_AT_TRIP_START",
                "observedAt": entry.observed_at,
                "perLitre": unit,
                "currency": entry.currency,
            }
        return None


def uses_liquid_fuel(vehicle: Vehicle):
    return vehicle.powertrain != "EV" and vehicle.fuel_type != "ELECTRIC"


def load_history(db, vehicle: Vehicle, start, end, now, *, match: bool):
    if not uses_liquid_fuel(vehicle):
        return FuelHistory([], [], {})
    receipts = list(
        db.scalars(
            select(FuelEntry)
            .where(
                FuelEntry.tenant_id == vehicle.tenant_id,
                FuelEntry.vehicle_id == vehicle.id,
                FuelEntry.observed_at <= now,
            )
            .order_by(FuelEntry.observed_at, FuelEntry.odometer_km, FuelEntry.id)
        )
    )
    tanks = [
        tank
        for tank in full_tanks(receipts)
        if tank.qualifies and tank.end >= start - TANK_MAX_AGE and tank.start <= end
    ]
    matches = {}
    if tanks and match:
        lower, upper = tanks[0].start, tanks[-1].end
        # Only the small metrics used for matching travel across the wire, never routes or events.
        m = Trip.metrics
        readings = [
            TripFuel(*row)
            for row in db.execute(
                select(
                    Trip.start_at,
                    Trip.end_at,
                    m["fuelMethod"].as_string(),
                    m["fuelLitres"].as_float(),
                    m["distanceKm"].as_float(),
                    m["fuelCoverage"].as_float(),
                    m["distanceCoverage"].as_float(),
                    Trip.status,
                )
                .where(
                    Trip.tenant_id == vehicle.tenant_id,
                    Trip.vehicle_id == vehicle.id,
                    Trip.start_at < upper,
                    or_(Trip.end_at > lower, Trip.start_at >= lower),
                )
                .order_by(Trip.start_at, Trip.id)
            )
        ]
        for tank in tanks:
            if result := match_maf(tank, readings):
                matches[tank] = result
    return FuelHistory(receipts, tanks, matches)


def trip_estimates(db, vehicle, trips, now):
    if not uses_liquid_fuel(vehicle):
        return [None] * len(trips)
    readings = [TripFuel.from_trip(trip) for trip in trips]
    if not readings:
        return []
    history = load_history(
        db,
        vehicle,
        min(t.start for t in readings),
        max(t.end or t.start for t in readings),
        now,
        match=any(t.method == MAF and t.end is not None for t in readings),
    )
    return [history.estimate(trip) for trip in readings]
