"""What the advisor's language model may see about one car: the current state, recent readings and drives.

Nothing here identifies the owner or the car on the road: no VIN, plate, documents or locations.
"""

import time
from collections import defaultdict
from datetime import UTC, datetime

from sqlalchemy import select

from yazzy.infrastructure.models import Maintenance, Sample

# The car report the phone keeps on the vehicle (apps/mobile/components/car.ts, CarProfile). VIN, the parked spot and
# the decoded VIN model stay out.
PROFILE_KEYS = (
    "readAt", "protocol", "obdStandard", "fuelType", "ignition", "mil", "dtcCount", "stored", "pending",
    "permanent", "readiness", "distanceSinceClearKm", "distanceWithMilKm", "warmupsSinceClear",
    "minutesWithMil", "minutesSinceClear", "odometerKm", "batteryVoltage", "ecuYear", "signals", "signalsAt",
)  # fmt: skip
# Readings worth a range over the last days. Positions, counters and switches are left out.
RANGED = (
    "ENGINE_RPM", "VEHICLE_SPEED", "COOLANT_TEMP", "AMBIENT_TEMP", "INTAKE_TEMP", "INTAKE_PRESSURE", "MAF",
    "ENGINE_LOAD", "THROTTLE", "SHORT_FUEL_TRIM", "LONG_FUEL_TRIM", "FUEL_RATE", "MODULE_VOLTAGE",
    "ADAPTER_VOLTAGE", "FUEL_LEVEL", "ODOMETER",
)  # fmt: skip
WINDOW_DAYS = 7
MAX_SAMPLES = 50000
TRIP_KEYS = (
    "distanceKm", "fuelLitres", "durationSeconds", "movingSeconds", "idleEngineSeconds", "idleFuelLitres",
)  # fmt: skip


def _when(at) -> str | None:
    if not isinstance(at, int | float):
        return None
    seconds = at / 1000 if at > 1e12 else at  # the phone stores milliseconds
    return datetime.fromtimestamp(seconds, UTC).isoformat(timespec="minutes")


def _readings(db, ctx, vehicle_id) -> dict:
    since = time.time() - WINDOW_DAYS * 86400
    rows = db.execute(
        select(Sample.signal, Sample.value, Sample.unit, Sample.observed_at)
        .where(
            Sample.tenant_id == ctx.tenant_id,
            Sample.vehicle_id == vehicle_id,
            Sample.observed_at >= since,
            Sample.signal.in_(RANGED + ("DTC",)),
        )
        .order_by(Sample.observed_at.desc())
        .limit(MAX_SAMPLES)
    ).all()
    values: dict[str, list[float]] = defaultdict(list)
    latest: dict[str, dict] = {}
    codes: set[str] = set()
    for signal, value, unit, at in rows:
        if signal == "DTC":
            codes.update(value if isinstance(value, list) else [str(value)])
            continue
        if not isinstance(value, int | float) or isinstance(value, bool):
            continue
        values[signal].append(value)
        latest.setdefault(signal, {"value": value, "unit": unit, "at": _when(at)})
    ranges = {
        signal: {
            **latest[signal],
            "min": min(v),
            "max": max(v),
            "average": round(sum(v) / len(v), 2),
            "count": len(v),
        }
        for signal, v in values.items()
    }
    return {"days": WINDOW_DAYS, "signals": ranges, "faultCodesSeen": sorted(codes)}


def _trip(t) -> dict:
    m = t.metrics or {}
    out = {k: m[k] for k in TRIP_KEYS if m.get(k) is not None}
    if m.get("fuelLitres") and m.get("distanceKm"):
        out["litresPer100Km"] = round(100 * m["fuelLitres"] / m["distanceKm"], 1)
    events: dict[str, int] = defaultdict(int)
    for e in m.get("drivingEvents") or []:
        events[e.get("type", "OTHER")] += 1
    if events:
        out["drivingEvents"] = dict(events)
    return {"start": _when(t.start_at), "status": t.status, **out}


def car_snapshot(db, ctx, v, trips: list, findings: list) -> dict:
    profile = v.profile or {}
    records = db.scalars(
        select(Maintenance)
        .where(Maintenance.tenant_id == ctx.tenant_id, Maintenance.vehicle_id == v.id)
        .order_by(Maintenance.observed_at.desc())
        .limit(10)
    )
    recent = sorted(trips, key=lambda t: t.start_at, reverse=True)[:5]
    report = {k: profile[k] for k in PROFILE_KEYS if k in profile}
    for key in ("readAt", "signalsAt"):
        if key in report:
            report[key] = _when(report[key])
    return {
        "now": _when(time.time()),
        "vehicle": {
            "make": v.make,
            "model": v.model,
            "year": v.year,
            "fuel": v.fuel_type,
            "powertrain": v.powertrain,
            "odometerKm": v.odometer_km,
            "simulated": v.origin == "SIMULATED",
        },
        "lastCarReport": report,
        "recentReadings": _readings(db, ctx, v.id),
        "recentTrips": [_trip(t) for t in recent],
        "openFindings": [
            {"severity": f.severity, "type": f.type, "summary": f.summary, "evidence": f.evidence}
            for f in findings[:5]
        ],
        "serviceRecords": [
            {
                "what": r.description,
                "date": _when(r.observed_at),
                "odometerKm": r.odometer_km,
                "nextDueKm": r.next_due_km,
            }
            for r in records
        ],
    }
