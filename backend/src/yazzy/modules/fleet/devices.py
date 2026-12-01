"""Device assignment history and serialization of recorder changes."""

from sqlalchemy import select

from yazzy.infrastructure.models import Assignment, Device, Vehicle
from yazzy.modules.identity.policy import audit, fail


def lock_device(db, tenant_id, device_id):
    device = db.scalar(
        select(Device)
        .where(
            Device.id == device_id,
            Device.tenant_id == tenant_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if device is None or device.revoked:
        fail("DEVICE_NOT_FOUND", 404)
    return device


def latest_assignment(db, device):
    return db.scalar(
        select(Assignment)
        .where(
            Assignment.tenant_id == device.tenant_id,
            Assignment.device_id == device.id,
        )
        .order_by(Assignment.valid_from.desc())
        .limit(1)
    )


def create_assignment(db, ctx, device, vehicle, start, replace_source=None, *, business_only=False):
    lock_device(db, ctx.tenant_id, device.id)
    vehicle = db.scalar(
        select(Vehicle)
        .where(
            Vehicle.id == vehicle.id,
            Vehicle.tenant_id == ctx.tenant_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not vehicle or vehicle.archived or (business_only and vehicle.category != "BUSINESS"):
        fail("VEHICLE_NOT_FOUND", 404)
    conflicts = db.scalars(
        select(Assignment).where(
            Assignment.tenant_id == ctx.tenant_id,
            (Assignment.valid_until.is_(None)) | (Assignment.valid_until > start),
            (Assignment.device_id == device.id) | (Assignment.vehicle_id == vehicle.id),
        )
    )
    for previous in conflicts:
        if start <= previous.valid_from or previous.valid_until is not None:
            fail("OVERLAPPING_ASSIGNMENT", 409)
        if previous.vehicle_id == vehicle.id and previous.device_id != device.id:
            other = db.get(Device, previous.device_id)
            if not (
                other and (other.revoked or (replace_source and other.source == replace_source))
            ):
                fail("PRIMARY_SOURCE_ALREADY_ASSIGNED", 409)
            if not other.revoked:
                other.revoked = True
                audit(db, ctx, "DEVICE_REPLACED", other.id)
        previous.valid_until = start
    assignment = Assignment(
        tenant_id=ctx.tenant_id, device_id=device.id, vehicle_id=vehicle.id, valid_from=start
    )
    db.add(assignment)
    db.flush()
    return assignment
