"""Resolve trip fuel and prices from telemetry, measured trip logs and full-tank intervals."""

from bisect import bisect_right
from dataclasses import dataclass
from math import isfinite

from sqlalchemy import and_, or_, select

from yazzy.infrastructure.models import FuelEntry, Trip, TripFuelLog, Vehicle
from yazzy.modules.trips.domain import EFFICIENCY_COVERAGE, aggregate

DAY = 86400
PRICE_MAX_AGE = 90 * DAY
TANK_MAX_AGE = 365 * DAY
TANK_COUNT = 3
MIN_TANK_KM = 100
TANK_MATCH_COVERAGE = 0.95
MEASURED = {"ECU_RATE", "VALIDATED_COUNTER"}
MAF = "MAF_ESTIMATE_PETROL"
DENSITY = "SPEED_DENSITY_PETROL"
AIR_ESTIMATES = (MAF, DENSITY)
CALIBRATED = {MAF: "CALIBRATED_MAF", DENSITY: "CALIBRATED_SPEED_DENSITY"}
LOGGABLE = {"CLOSED", "UNCERTAIN"}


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
    id: str
    start: float
    end: float | None
    method: str | None
    litres: float | None
    distance: float | None
    fuel_coverage: float
    distance_coverage: float
    status: str
    density: float | None
    density_coverage: float

    @classmethod
    def from_trip(cls, trip):
        m = trip.metrics or {}
        return cls(
            trip.id,
            trip.start_at,
            trip.end_at,
            m.get("fuelMethod"),
            m.get("fuelLitres"),
            m.get("distanceKm"),
            m.get("fuelCoverage") or 0,
            m.get("distanceCoverage") or 0,
            trip.status,
            m.get("speedDensityLitresPerLitre"),
            m.get("speedDensityCoverage") or 0,
        )

    def basis(self, minimum=EFFICIENCY_COVERAGE):
        if self.litres is not None and (self.fuel_coverage or 0) >= minimum:
            if self.method in MEASURED or self.method == MAF:
                return self.method, self.litres, self.fuel_coverage
        if self.density is not None and (self.density_coverage or 0) >= minimum:
            return DENSITY, self.density, self.density_coverage
        return None, None, 0


def match_air_model(tank, trips):
    """Fit one air model in a fully recorded tank after subtracting ECU-measured fuel."""
    recorded = measured = estimated = 0.0
    model = None
    previous_end = tank.start
    for trip in trips:
        if trip.start >= tank.end:
            break
        if trip.end is not None and trip.end <= tank.start:
            continue
        method, litres, _ = trip.basis(TANK_MATCH_COVERAGE)
        if (
            trip.end is None
            or trip.status in {"ACTIVE", "PAUSED"}
            or trip.start < previous_end
            or trip.end > tank.end
            or trip.distance is None
            or (trip.distance_coverage or 0) < TANK_MATCH_COVERAGE
            or method is None
        ):
            return None
        previous_end = trip.end
        recorded += trip.distance
        if method in MEASURED:
            measured += litres
        else:
            if model is not None and method != model:
                return None
            model = method
            estimated += litres
    if (
        not TANK_MATCH_COVERAGE <= recorded / tank.distance <= 2 - TANK_MATCH_COVERAGE
        or not estimated
    ):
        return None
    # Compare like distance when the odometer and telemetry differ slightly.
    reference = tank.litres * recorded / tank.distance - measured
    if plausible_factor(model, reference, estimated):
        return model, reference, estimated
    return None


def plausible_factor(method, actual, basis):
    if not basis:
        return False
    low, high = (0.5, 1.5) if method == MAF else (0.2, 12)
    return low <= actual / basis <= high


class FuelHistory:
    def __init__(self, vehicle, receipts, tanks, matches, logged):
        self.petrol = vehicle.fuel_type == "PETROL"
        self.displacement = (
            vehicle.engine_displacement_cc / 1000
            if self.petrol and vehicle.engine_displacement_cc
            else None
        )
        self.receipts = receipts
        self.purchase_times = [entry.observed_at for entry in receipts]
        self.tanks = tanks
        self.matches = matches
        self.logged = logged
        self.log_by_id = {trip.id: litres for trip, litres in logged}

    def reference(self, start, end):
        tanks = [tank for tank in self.tanks if tank.relevant(start, end)][-TANK_COUNT:]
        if not tanks:
            return None
        # Any recent matched tanks can correct MAF even if the latest full tank lacks trip telemetry.
        matches = [
            self.matches[tank]
            for tank in self.tanks
            if tank in self.matches and tank.relevant(start, end)
        ]
        maf = [(actual, raw) for model, actual, raw in matches if model == MAF][-TANK_COUNT:]
        distance = sum(tank.distance for tank in tanks)
        return {
            "fromAt": tanks[0].start,
            "toAt": tanks[-1].end,
            "distanceKm": distance,
            "litresPer100Km": 100 * sum(tank.litres for tank in tanks) / distance,
            "intervalCount": len(tanks),
            "mafIntervalCount": len(maf),
            "mafFactor": sum(actual for actual, _ in maf) / sum(raw for _, raw in maf)
            if maf
            else None,
            "speedDensityIntervalCount": min(
                TANK_COUNT, sum(model == DENSITY for model, _, _ in matches)
            ),
        }

    def air_fit(self, method, trip, logs):
        manual = []
        for sample, actual in logs:
            model, raw, coverage = sample.basis(TANK_MATCH_COVERAGE)
            if model == method and plausible_factor(method, actual * coverage, raw):
                manual.append((sample, actual * coverage, raw))
        tanks = [
            (actual, raw)
            for tank, (model, actual, raw) in self.matches.items()
            if model == method
            and tank.relevant(trip.start, trip.end)
            and not any(
                sample.start < tank.end and sample.end > tank.start for sample, _, _ in manual
            )
        ][-TANK_COUNT:]
        pairs = tanks + [(actual, raw) for _, actual, raw in manual]
        factor = (
            sum(actual for actual, _ in pairs) / sum(raw for _, raw in pairs) if pairs else None
        )
        return factor, len(manual), bool(tanks)

    def distance_fit(self, trip, logs):
        manual = [
            (sample, litres)
            for sample, litres in logs
            if sample.distance is not None
            and sample.distance >= 10
            and (sample.distance_coverage or 0) >= EFFICIENCY_COVERAGE
            and 0.1 <= 100 * litres / sample.distance <= 50
        ]
        tanks = [
            tank
            for tank in self.tanks
            if tank.relevant(trip.start, trip.end)
            and not any(sample.start < tank.end and sample.end > tank.start for sample, _ in manual)
        ][-TANK_COUNT:]
        km = sum(t.distance for t in tanks) + sum(s.distance for s, _ in manual)
        litres = sum(t.litres for t in tanks) + sum(v for _, v in manual)
        return litres / km if km else None, len(manual), bool(tanks)

    def estimate(self, trip):
        price = self.price_at(trip.start)
        fuel = rate = source = evidence = None
        coverage = count = 0
        logged = self.log_by_id.get(trip.id)
        if trip.end is not None and trip.status not in {"ACTIVE", "PAUSED"}:
            well_covered_distance = (
                trip.distance is not None and trip.distance_coverage >= EFFICIENCY_COVERAGE
            )
            method, basis, model_coverage = trip.basis()
            logs = [
                (sample, litres)
                for sample, litres in self.logged
                if sample.id != trip.id and abs(sample.end - trip.end) <= TANK_MAX_AGE
            ]
            if method in MEASURED:
                fuel, source, coverage = basis, method, model_coverage
            elif logged is not None:
                fuel, source, coverage = logged, "TRIP_LOG", 1
            elif method == MAF or (method == DENSITY and self.petrol):
                factor, count, tank_based = self.air_fit(method, trip, logs)
                scale = (
                    factor if factor is not None else (1 if method == MAF else self.displacement)
                )
                if scale is not None:
                    fuel, source, coverage = (
                        basis * scale,
                        CALIBRATED[method] if factor else method,
                        model_coverage,
                    )
                    if tank_based:
                        evidence = self.reference(trip.start, trip.end)
            if fuel is None and well_covered_distance and trip.distance >= 0.1:
                per_km, count, tank_based = self.distance_fit(trip, logs)
                if per_km is not None:
                    fuel, coverage = trip.distance * per_km, trip.distance_coverage
                    source = "TRIP_LOG_DISTANCE" if count else "TANK_TO_TANK_DISTANCE"
                    if tank_based:
                        evidence = self.reference(trip.start, trip.end)
            if fuel is not None and well_covered_distance and trip.distance >= 0.1:
                rate = 100 * fuel / trip.distance * trip.distance_coverage / coverage
        cost = fuel * price["perLitre"] if fuel is not None and price else None
        return {
            "litres": fuel,
            "litresPer100Km": rate,
            "source": source,
            "calibration": evidence,
            "loggedLitres": logged,
            "calibrationTripCount": count,
            "coverage": coverage,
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


def fuel_columns():
    m = Trip.metrics
    return (
        Trip.id,
        Trip.start_at,
        Trip.end_at,
        m["fuelMethod"].as_string(),
        m["fuelLitres"].as_float(),
        m["distanceKm"].as_float(),
        m["fuelCoverage"].as_float(),
        m["distanceCoverage"].as_float(),
        Trip.status,
        m["speedDensityLitresPerLitre"].as_float(),
        m["speedDensityCoverage"].as_float(),
    )


def load_history(db, vehicle: Vehicle, start, end, now, *, match: bool):
    if not uses_liquid_fuel(vehicle):
        return FuelHistory(vehicle, [], [], {}, [])
    scope = (Trip.tenant_id == vehicle.tenant_id, Trip.vehicle_id == vehicle.id)
    logged = [
        (TripFuel(*row[:-1]), row[-1])
        for row in db.execute(
            select(*fuel_columns(), TripFuelLog.litres)
            .join(
                TripFuelLog,
                and_(
                    Trip.id == TripFuelLog.id,
                    Trip.tenant_id == TripFuelLog.tenant_id,
                    Trip.vehicle_id == TripFuelLog.vehicle_id,
                    Trip.start_at == TripFuelLog.start_at,
                    Trip.end_at == TripFuelLog.end_at,
                ),
            )
            .where(
                *scope,
                Trip.end_at >= start - TANK_MAX_AGE,
                Trip.start_at <= end + TANK_MAX_AGE,
                Trip.status.in_(LOGGABLE),
            )
            .order_by(Trip.start_at, Trip.id)
        )
    ]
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
        readings = [
            TripFuel(*row)
            for row in db.execute(
                select(*fuel_columns())
                .where(
                    *scope,
                    Trip.start_at < upper,
                    or_(Trip.end_at > lower, Trip.start_at >= lower),
                )
                .order_by(Trip.start_at, Trip.id)
            )
        ]
        for tank in tanks:
            if result := match_air_model(tank, readings):
                matches[tank] = result
    return FuelHistory(vehicle, receipts, tanks, matches, logged)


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
        match=any(t.end is not None and t.basis()[0] in AIR_ESTIMATES for t in readings),
    )
    return [history.estimate(trip) for trip in readings]


def fuel_totals(db, vehicle, trips, now):
    estimates = trip_estimates(db, vehicle, trips, now)
    readings = []
    estimated = False
    for trip, fuel in zip(trips, estimates, strict=True):
        m = trip.metrics
        method = fuel["source"] if fuel and fuel["litres"] is not None else m.get("fuelMethod")
        estimated |= method is not None and method not in MEASURED | {"TRIP_LOG", "UNAVAILABLE"}
        if fuel and fuel["litres"] is not None:
            m = {
                **m,
                "fuelLitres": fuel["litres"],
                "coveredFuelSeconds": m["durationSeconds"] * fuel["coverage"],
            }
        readings.append(m)
    return {**aggregate(readings), "includesEstimates": estimated}
