"""The Business dashboard: every car in the Business group with its last drive, distances and whereabouts, and
where a car is right now while it is being driven."""

import time

from fastapi import APIRouter, Depends
from sqlalchemy import func, select

from yazzy.infrastructure.db import get_db
from yazzy.infrastructure.models import Assignment, Device, Sample, Trip, Vehicle
from yazzy.modules.fleet.devices import create_assignment, latest_assignment, lock_device
from yazzy.modules.identity.policy import (
    audit,
    authenticate,
    fail,
    require_role,
    vehicle,
    vehicle_scope,
)
from yazzy.modules.telemetry.contracts import Contract, Identifier

router = APIRouter(prefix="/api/v1/business")
recorder_router = APIRouter(prefix="/api/v1/vehicles")
LIVE_SECONDS = 120  # the phone uploads every few seconds while recording; older than this is not "now"
DAY = 86400


class DeviceAssignmentInput(Contract):
    vehicle_id: Identifier | None


class BusinessDevice(Contract):
    id: str
    name: str
    vehicle_id: str | None
    last_vehicle_name: str


class RecorderAssignment(Contract):
    device_id: str
    assignment_id: str


class VehicleRecorder(Contract):
    assignment: RecorderAssignment | None


def device_view(device, assignment, name):
    return {
        "id": device.id, "name": device.name, "lastVehicleName": name,
        "vehicleId": assignment.vehicle_id if assignment and assignment.valid_until is None else None,
    }


@router.get("/devices", response_model=list[BusinessDevice])
def business_devices(ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    require_role(ctx)
    ranked = select(
        Assignment.id,
        func.row_number().over(partition_by=Assignment.device_id, order_by=Assignment.valid_from.desc()).label("rank"),
    ).where(Assignment.tenant_id == ctx.tenant_id).subquery()
    rows = db.execute(select(Device, Assignment, Vehicle.name)
        .join(Assignment, Assignment.device_id == Device.id)
        .join(ranked, ranked.c.id == Assignment.id)
        .join(Vehicle, Vehicle.id == Assignment.vehicle_id)
        .where(
            Device.tenant_id == ctx.tenant_id, Device.revoked.is_(False), Device.origin == "REAL",
            Assignment.tenant_id == ctx.tenant_id, Vehicle.tenant_id == ctx.tenant_id,
            ranked.c.rank == 1, Vehicle.category == "BUSINESS",
        )
        .order_by(Device.name, Device.id)
    )
    return [device_view(device, assignment, name) for device, assignment, name in rows]


@router.put("/devices/{device_id}/assignment", response_model=BusinessDevice)
def change_device_assignment(
    device_id: str, data: DeviceAssignmentInput, ctx=Depends(authenticate), db=Depends(get_db, scope="function"),
):
    require_role(ctx)
    device = lock_device(db, ctx.tenant_id, device_id)
    previous = latest_assignment(db, device)
    source = db.get(Vehicle, previous.vehicle_id) if previous else None
    if device.origin != "REAL" or not source or source.tenant_id != ctx.tenant_id or source.category != "BUSINESS":
        fail("DEVICE_NOT_FOUND", 404)
    current = previous if previous.valid_until is None else None
    if data.vehicle_id is None:
        if current:
            now = time.time()
            if now <= current.valid_from:
                fail("OVERLAPPING_ASSIGNMENT", 409)
            current.valid_until = now
            audit(db, ctx, "DEVICE_UNASSIGNED", device.id, {"vehicleId": current.vehicle_id})
        return device_view(device, None, source.name)
    target = vehicle(db, ctx, data.vehicle_id, write=True)
    if target.archived or target.category != "BUSINESS" or target.origin != device.origin:
        fail("VEHICLE_NOT_FOUND", 404)
    if current and current.vehicle_id == target.id:
        return device_view(device, current, target.name)
    assignment = create_assignment(db, ctx, device, target, time.time(), business_only=True)
    audit(db, ctx, "DEVICE_ASSIGNED", device.id, {"vehicleId": target.id})
    return device_view(device, assignment, target.name)


@recorder_router.get("/{vehicle_id}/recorder-assignment", response_model=VehicleRecorder)
def recorder_assignment(
    vehicle_id: str, ctx=Depends(authenticate), db=Depends(get_db, scope="function"),
):
    target = vehicle(db, ctx, vehicle_id)
    if target.archived:
        fail("VEHICLE_NOT_FOUND", 404)
    now = time.time()
    assignment = db.scalar(select(Assignment)
        .join(Device, Device.id == Assignment.device_id)
        .where(
            Assignment.tenant_id == ctx.tenant_id, Assignment.vehicle_id == target.id,
            Device.tenant_id == ctx.tenant_id, Device.revoked.is_(False),
            Assignment.valid_from <= now, (Assignment.valid_until.is_(None)) | (Assignment.valid_until > now),
        ).order_by(Assignment.valid_from.desc()).limit(1))
    return {"assignment": {"deviceId": assignment.device_id, "assignmentId": assignment.id} if assignment else None}


def latest(db, ctx, vehicle_id: str, signal: str, since: float):
    return db.scalar(
        select(Sample)
        .where(Sample.tenant_id == ctx.tenant_id, Sample.vehicle_id == vehicle_id, Sample.signal == signal,
               Sample.observed_at >= since)
        .order_by(Sample.observed_at.desc())
        .limit(1)
    )


def position_of(sample) -> dict | None:
    value = sample.value if sample else None
    if not isinstance(value, dict) or value.get("latitude") is None or value.get("longitude") is None:
        return None
    return {"latitude": value["latitude"], "longitude": value["longitude"], "accuracy": value.get("accuracy"),
            "at": sample.observed_at}


def last_point(trip) -> dict | None:
    route = (trip.metrics or {}).get("route") or [] if trip else []
    point = route[-1] if route else None
    if not point or point.get("latitude") is None:
        return None
    return {"latitude": point["latitude"], "longitude": point["longitude"], "accuracy": point.get("accuracy"),
            "at": point.get("time") or trip.end_at or trip.start_at}


def distance(trips, since: float) -> float:
    return round(sum((t.metrics or {}).get("distanceKm") or 0 for t in trips if t.start_at >= since), 1)


@router.get("/dashboard")
def dashboard(ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    now = time.time()
    cars = list(db.scalars(
        vehicle_scope(select(Vehicle), ctx).where(Vehicle.archived.is_(False), Vehicle.category == "BUSINESS")
        .order_by(Vehicle.created_at)
    ))
    rows = []
    for v in cars:
        trips = list(db.scalars(
            select(Trip).where(Trip.tenant_id == ctx.tenant_id, Trip.vehicle_id == v.id, Trip.start_at >= now - 30 * DAY)
            .order_by(Trip.start_at.desc())
        ))
        last_trip = trips[0] if trips else db.scalar(
            select(Trip).where(Trip.tenant_id == ctx.tenant_id, Trip.vehicle_id == v.id)
            .order_by(Trip.start_at.desc()).limit(1)
        )
        speed = latest(db, ctx, v.id, "VEHICLE_SPEED", now - LIVE_SECONDS)
        rpm = latest(db, ctx, v.id, "ENGINE_RPM", now - LIVE_SECONDS)
        live = bool((speed and (speed.value or 0) > 1) or (rpm and (rpm.value or 0) > 0))
        gps = latest(db, ctx, v.id, "GPS", now - (LIVE_SECONDS if live else 30 * DAY))
        position = position_of(gps)
        parked = (v.profile or {}).get("parked") if isinstance(v.profile, dict) else None
        if not live:
            # Where it stands: the newest of its last GPS reading, its last trip's end and the phone's parked spot.
            spots = [p for p in (position, last_point(last_trip), parked if isinstance(parked, dict) else None) if p]
            spots = [p for p in spots if p.get("latitude") is not None]
            position = max(spots, key=lambda p: p.get("at") or 0) if spots else None
        rows.append({
            "id": v.id, "name": v.name, "make": v.make, "model": v.model, "year": v.year,
            "live": live, "speedKmh": round(speed.value) if live and speed and speed.value is not None else None,
            "position": position,
            "lastTrip": {"startAt": last_trip.start_at, "endAt": last_trip.end_at,
                         "distanceKm": (last_trip.metrics or {}).get("distanceKm")} if last_trip else None,
            "km7": distance(trips, now - 7 * DAY), "km30": distance(trips, now - 30 * DAY), "trips30": len(trips), "odometerKm": v.odometer_km,
        })
    driven = [r for r in rows if r["lastTrip"]]
    last = max(driven, key=lambda r: r["lastTrip"]["endAt"] or r["lastTrip"]["startAt"]) if driven else None
    return {
        "cars": rows,
        "summary": {"cars": len(rows), "liveNow": sum(r["live"] for r in rows), "km30": round(sum(r["km30"] for r in rows), 1),
                    "trips30": sum(r["trips30"] for r in rows), "lastDriven": last["id"] if last else None},
        "at": now,
    }
