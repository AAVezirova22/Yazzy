"""Business membership management and the email-bound invitation flow."""

import secrets
import time
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import Field
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from yazzy.api.accounts import (
    EMAIL,
    AccountSession,
    Login,
    check_password,
    hash_password,
    signed_in,
    subject,
    throttle,
)
from yazzy.infrastructure.db import get_db, set_tenant
from yazzy.infrastructure.models import (
    Account,
    BusinessInvitation,
    LoginSession,
    Membership,
    Organisation,
    Vehicle,
)
from yazzy.modules.identity.policy import (
    OWNERS,
    Context,
    audit,
    authenticate,
    digest,
    fail,
    require_role,
)
from yazzy.modules.telemetry.contracts import Contract, Identifier

router = APIRouter(prefix="/api/v1")
BusinessRole = Literal["FLEET_MANAGER", "DRIVER"]
INVITE_LIFETIME = 7 * 86400
BOOTSTRAP_SUBJECTS = {"local-personal", "local-fleet"}


class InviteInput(Contract):
    email: str = Field(min_length=3, max_length=254)
    role: BusinessRole


class AcceptInvitation(Login):
    code: str = Field(min_length=32, max_length=128)
    name: str = Field(default="", max_length=80)


class MemberUpdate(Contract):
    role: BusinessRole | None = None
    vehicle_ids: list[Identifier] | None = None


class InvitationView(Contract):
    id: str
    email: str
    role: BusinessRole
    expires_at: float


class IssuedInvitation(InvitationView):
    code: str


class MemberView(Contract):
    id: str
    name: str
    email: str | None
    role: str
    vehicle_ids: list[str]
    editable: bool


class BusinessVehicle(Contract):
    id: str
    name: str


class BusinessTeam(Contract):
    can_invite: bool
    members: list[MemberView]
    invitations: list[InvitationView]
    vehicles: list[BusinessVehicle]


def require_membership_owner(ctx):
    require_role(ctx, OWNERS)
    if ctx.subject in BOOTSTRAP_SUBJECTS:
        fail("ROLE_ACCESS_DENIED", 403)


def lock_organisation(db, tenant_id):
    # Serialize invitation and member changes within the workspace.
    db.execute(select(Organisation.id).where(Organisation.id == tenant_id).with_for_update())


def active_invitation(invitation, now):
    return invitation.closed_at is None and invitation.expires_at > now


def invitation_view(invitation):
    return {
        "id": invitation.id,
        "email": invitation.email,
        "role": invitation.role,
        "expiresAt": invitation.expires_at,
    }


def member_view(member, account):
    return {
        "id": member.id,
        "name": account.name if account else member.subject,
        "email": account.email if account else None,
        "role": member.role,
        "vehicleIds": member.vehicle_ids,
        "editable": member.business_only,
    }


@router.get("/business/members", response_model=BusinessTeam)
def list_members(ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    require_role(ctx)
    can_invite = ctx.role in OWNERS and ctx.subject not in BOOTSTRAP_SUBJECTS
    query = select(Membership).where(
        Membership.tenant_id == ctx.tenant_id,
        Membership.active.is_(True),
        Membership.subject.not_in(BOOTSTRAP_SUBJECTS),
    )
    if not can_invite:
        query = query.where(Membership.business_only.is_(True), Membership.role == "DRIVER")
    members = list(db.scalars(query.order_by(Membership.subject)))
    accounts = {
        a.id: a
        for a in db.scalars(
            select(Account).where(
                Account.id.in_(
                    [
                        m.subject.removeprefix("account:")
                        for m in members
                        if m.subject.startswith("account:")
                    ]
                )
            )
        )
    }
    invitations = []
    if can_invite:
        invitations = list(
            db.scalars(
                select(BusinessInvitation)
                .where(
                    BusinessInvitation.tenant_id == ctx.tenant_id,
                    BusinessInvitation.closed_at.is_(None),
                    BusinessInvitation.expires_at > time.time(),
                )
                .order_by(BusinessInvitation.email)
            )
        )
    vehicles = db.execute(
        select(Vehicle.id, Vehicle.name)
        .where(
            Vehicle.tenant_id == ctx.tenant_id,
            Vehicle.category == "BUSINESS",
            Vehicle.archived.is_(False),
        )
        .order_by(Vehicle.name, Vehicle.id)
    )
    return {
        "canInvite": can_invite,
        "members": [
            member_view(m, accounts.get(m.subject.removeprefix("account:"))) for m in members
        ],
        "invitations": [invitation_view(i) for i in invitations],
        "vehicles": [{"id": vehicle.id, "name": vehicle.name} for vehicle in vehicles],
    }


@router.post("/business/invitations", status_code=201, response_model=IssuedInvitation)
def invite(data: InviteInput, ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    require_membership_owner(ctx)
    email = data.email.strip().lower()
    if not EMAIL.fullmatch(email):
        fail("INVALID_EMAIL", 422)
    lock_organisation(db, ctx.tenant_id)
    account = db.scalar(select(Account).where(Account.email == email))
    if account and db.scalar(
        select(Membership.id).where(
            Membership.subject == subject(account),
            Membership.tenant_id == ctx.tenant_id,
            Membership.active.is_(True),
        )
    ):
        fail("ALREADY_A_MEMBER", 409)
    invitation = db.scalar(
        select(BusinessInvitation).where(
            BusinessInvitation.tenant_id == ctx.tenant_id,
            BusinessInvitation.email == email,
        )
    )
    if invitation is None:
        invitation = BusinessInvitation(tenant_id=ctx.tenant_id, email=email)
        db.add(invitation)
    code = secrets.token_urlsafe(32)
    invitation.role = data.role
    invitation.token_hash = digest(code)
    invitation.expires_at = time.time() + INVITE_LIFETIME
    invitation.closed_at = None
    try:
        db.flush()
    except IntegrityError:
        fail("INVITATION_CHANGED", 409)
    audit(db, ctx, "BUSINESS_INVITATION_CREATED", invitation.id, {"role": data.role})
    return {**invitation_view(invitation), "code": code}


@router.delete("/business/invitations/{invitation_id}")
def revoke_invitation(
    invitation_id: str, ctx=Depends(authenticate), db=Depends(get_db, scope="function")
):
    require_membership_owner(ctx)
    lock_organisation(db, ctx.tenant_id)
    invitation = db.scalar(
        select(BusinessInvitation).where(
            BusinessInvitation.id == invitation_id,
            BusinessInvitation.tenant_id == ctx.tenant_id,
        )
    )
    if not invitation:
        fail("INVITATION_NOT_FOUND", 404)
    if active_invitation(invitation, time.time()):
        invitation.closed_at = time.time()
        audit(db, ctx, "BUSINESS_INVITATION_REVOKED", invitation.id)
    return {"revoked": True}


@router.post("/auth/invitations/accept", response_model=AccountSession)
def accept_invitation(
    data: AcceptInvitation, request: Request, db=Depends(get_db, scope="function")
):
    from yazzy.api.main import login_failed

    email = data.email.strip().lower()
    address = throttle(request, email)
    code_hash = digest(data.code.strip())
    invitation = db.scalar(
        select(BusinessInvitation).where(BusinessInvitation.token_hash == code_hash)
    )
    if (
        not invitation
        or invitation.email != email
        or not active_invitation(invitation, time.time())
    ):
        fail("INVALID_INVITATION", 404)
    account = db.scalar(select(Account).where(Account.email == email))
    if account and not check_password(data.password, account.password_hash):
        login_failed(address, email)
        time.sleep(1)
        fail("INVALID_LOGIN", 401)
    if not account and len(data.password) < 8:
        fail("PASSWORD_TOO_SHORT", 422)
    lock_organisation(db, invitation.tenant_id)
    now = time.time()
    consumed = db.execute(
        update(BusinessInvitation)
        .where(
            BusinessInvitation.id == invitation.id,
            BusinessInvitation.token_hash == code_hash,
            BusinessInvitation.closed_at.is_(None),
            BusinessInvitation.expires_at > now,
        )
        .values(closed_at=now)
    )
    if consumed.rowcount != 1:
        fail("INVALID_INVITATION", 404)
    if not account:
        account = Account(
            email=email, name=data.name.strip(), password_hash=hash_password(data.password)
        )
        db.add(account)
        try:
            db.flush()
        except IntegrityError:
            fail("EMAIL_TAKEN", 409)
    member = db.scalar(
        select(Membership).where(
            Membership.subject == subject(account),
            Membership.tenant_id == invitation.tenant_id,
        )
    )
    if member and (member.active or member.role in OWNERS):
        fail("ALREADY_A_MEMBER", 409)
    if member is None:
        member = Membership(subject=subject(account), tenant_id=invitation.tenant_id)
        db.add(member)
    member.active = True
    member.role = invitation.role
    member.vehicle_ids = []
    member.business_only = True
    db.flush()
    set_tenant(db, member.tenant_id)
    audit(
        db,
        Context.from_member(member),
        "BUSINESS_INVITATION_ACCEPTED",
        invitation.id,
    )
    return signed_in(db, account, member, new=False)


def get_member(db, ctx, member_id):
    member = db.scalar(
        select(Membership)
        .where(
            Membership.id == member_id,
            Membership.tenant_id == ctx.tenant_id,
            Membership.active.is_(True),
        )
        .with_for_update()
    )
    if not member:
        fail("MEMBER_NOT_FOUND", 404)
    if not member.business_only or member.role in OWNERS:
        fail("ROLE_ACCESS_DENIED", 403)
    return member


@router.patch("/business/members/{member_id}", response_model=MemberView)
def update_member(
    member_id: str,
    data: MemberUpdate,
    ctx=Depends(authenticate),
    db=Depends(get_db, scope="function"),
):
    require_role(ctx)
    if data.role is not None:
        require_membership_owner(ctx)
    lock_organisation(db, ctx.tenant_id)
    member = get_member(db, ctx, member_id)
    if ctx.role not in OWNERS and member.role != "DRIVER":
        fail("ROLE_ACCESS_DENIED", 403)
    role = data.role or member.role
    if data.vehicle_ids is not None:
        ids = sorted(set(data.vehicle_ids))
        if ids and role != "DRIVER":
            fail("DRIVER_ROLE_REQUIRED", 422)
        allowed = set(
            db.scalars(
                select(Vehicle.id).where(
                    Vehicle.id.in_(ids),
                    Vehicle.tenant_id == ctx.tenant_id,
                    Vehicle.category == "BUSINESS",
                    Vehicle.archived.is_(False),
                )
            )
        )
        if allowed != set(ids):
            fail("VEHICLE_NOT_FOUND", 404)
        member.vehicle_ids = ids
    if role != "DRIVER":
        member.vehicle_ids = []
    member.role = role
    audit(
        db,
        ctx,
        "BUSINESS_MEMBER_UPDATED",
        member.id,
        {"role": role, "vehicleIds": member.vehicle_ids},
    )
    account = (
        db.get(Account, member.subject.removeprefix("account:"))
        if member.subject.startswith("account:")
        else None
    )
    return member_view(member, account)


@router.delete("/business/members/{member_id}")
def remove_member(member_id: str, ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    require_membership_owner(ctx)
    lock_organisation(db, ctx.tenant_id)
    member = get_member(db, ctx, member_id)
    member.active = False
    member.vehicle_ids = []
    # Old sessions must stay invalid if the same member later accepts a fresh invitation.
    db.execute(delete(LoginSession).where(LoginSession.membership_id == member.id))
    audit(db, ctx, "BUSINESS_MEMBER_REMOVED", member.id)
    return {"removed": True}
