"""Accounts: register and sign in with e-mail and password; the app keeps a long-lived token for fingerprint and
face unlock on the phone.

Accounts can also join Business workspaces through invitations. The first account registered from a phone
that is signed in to the shared "personal-sandbox" workspace (the app before accounts existed) takes that
workspace over, so its car and trips stay; every other account starts with an empty garage.
"""

import hashlib
import hmac
import re
import secrets
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import case, delete, select

from yazzy.config import settings
from yazzy.infrastructure.db import get_db
from yazzy.infrastructure.models import Account, LoginSession, Membership, Organisation
from yazzy.modules.identity.policy import (
    ACCOUNT_TOKEN_SECONDS,
    OWNERS,
    authenticate,
    digest,
    fail,
    new_session,
)
from yazzy.modules.telemetry.contracts import Identifier

router = APIRouter(prefix="/api/v1/auth")
SHARED = "personal-sandbox"
EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")


class Register(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=200)
    name: str = Field(default="", max_length=80)
    # Ask to keep the shared workspace this phone is signed in to (the request must carry that session).
    claim: bool = False


class Login(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=200)


class WorkspaceSelection(BaseModel):
    tenantId: Identifier


class WorkspaceView(BaseModel):
    tenantId: str
    name: str
    role: str
    current: bool


class AccountView(BaseModel):
    id: str
    email: str
    name: str


class AccountSession(BaseModel):
    token: str
    account: AccountView
    tenantId: str
    role: str
    businessOnly: bool
    new: bool


class BrowserSession(BaseModel):
    tenantId: str
    csrfToken: str


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${salt.hex()}${key.hex()}"


def check_password(password: str, stored: str) -> bool:
    try:
        _, n, r, p, salt, key = stored.split("$")
        got = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), dklen=32)
        return hmac.compare_digest(got.hex(), key)
    except (ValueError, TypeError):
        return False


def subject(account: Account) -> str:
    return f"account:{account.id}"


def require_password_accounts():
    if not settings.accounts_enabled:
        fail("PASSWORD_ACCOUNTS_DISABLED", 404)


def throttle(request: Request, account: str):
    """Sign-in attempts are limited per source address and per account, so one account under attack, or one noisy
    address, does not stop anybody else from signing in."""
    from yazzy.api.main import login_locked

    address = request.client.host if request.client else "unknown"
    wait = login_locked(address, account)
    if wait:
        raise HTTPException(429, {"code": "TOO_MANY_ATTEMPTS", "retryAfter": wait}, headers={"Retry-After": str(wait)})
    return address


def shared_session(request: Request, db) -> bool:
    """Whether the request carries a live session of the shared workspace, with its CSRF token."""
    session = db.get(LoginSession, digest(request.cookies.get("yazzy_session", "")))
    if not session or session.expires_at < time.time():
        return False
    if not secrets.compare_digest(request.headers.get("x-csrf-token", ""), session.csrf):
        return False
    member = db.get(Membership, session.membership_id)
    return bool(member and member.tenant_id == SHARED)


def retire_shared_access(db, owner: Membership):
    """Once an account owns the shared workspace, the shared sign-in (and every session it opened) loses access to it,
    in the same transaction as the claim."""
    legacy = list(
        db.scalars(
            select(Membership).where(
                Membership.tenant_id == SHARED,
                Membership.id != owner.id,
                ~Membership.subject.like("account:%"),
            )
        )
    )
    for old in legacy:
        old.active = False
        db.execute(delete(LoginSession).where(LoginSession.membership_id == old.id))


def signed_in(db, account: Account, member: Membership, new: bool) -> dict:
    token, _ = new_session(db, member, lifetime=ACCOUNT_TOKEN_SECONDS)
    return {"token": token, "account": {"id": account.id, "email": account.email, "name": account.name},
            "tenantId": member.tenant_id, "role": member.role, "businessOnly": member.business_only, "new": new}


@router.post("/register", status_code=201, response_model=AccountSession)
def register(data: Register, request: Request, db=Depends(get_db, scope="function")):
    require_password_accounts()
    email = data.email.strip().lower()
    throttle(request, email)
    if not EMAIL.match(email):
        fail("INVALID_EMAIL", 422)
    if db.scalar(select(Account).where(Account.email == email)):
        fail("EMAIL_TAKEN", 409)
    account = Account(email=email, name=data.name.strip(), password_hash=hash_password(data.password))
    db.add(account)
    db.flush()
    # Lock the shared workspace first: two simultaneous claims queue here, and the second finds it already taken.
    shared_org = db.scalar(select(Organisation).where(Organisation.id == SHARED).with_for_update())
    claimed = db.scalar(
        select(Membership).where(Membership.tenant_id == SHARED, Membership.subject.like("account:%")).limit(1)
    )
    if data.claim and not claimed and shared_org and shared_session(request, db):
        tenant = SHARED
    else:
        org = Organisation(name=f"{account.name}'s garage" if account.name else "My garage")
        db.add(org)
        db.flush()
        tenant = org.id
    member = Membership(subject=subject(account), tenant_id=tenant, role="OWNER")
    db.add(member)
    db.flush()
    if tenant == SHARED:
        retire_shared_access(db, member)
    return signed_in(db, account, member, new=True)


@router.post("/login", response_model=AccountSession | BrowserSession)
def login(data: Login, request: Request, response: Response, browser: bool = False, db=Depends(get_db, scope="function")):
    from yazzy.api.main import login_failed

    if browser and request.headers.get("origin") not in {None, *settings.allowed_web_origins}:
        fail("ORIGIN_DENIED", 403)
    require_password_accounts()
    email = data.email.strip().lower()
    address = throttle(request, email)
    account = db.scalar(select(Account).where(Account.email == email))
    if not account or not check_password(data.password, account.password_hash):
        login_failed(address, email)
        time.sleep(1)  # slows password guessing; runs in the threadpool
        fail("INVALID_LOGIN", 401)
    member = db.scalar(
        select(Membership)
        .where(Membership.subject == subject(account), Membership.active.is_(True))
        .order_by(case((Membership.role.in_(OWNERS), 0), else_=1), Membership.id)
        .limit(1)
        .with_for_update()
    )
    if not member:
        fail("MEMBERSHIP_REVOKED", 403)
    if browser:
        token, csrf = new_session(db, member)
        response.set_cookie("yazzy_session", token, httponly=True, samesite="lax",
                            secure=settings.environment != "development", max_age=28800)
        return {"tenantId": member.tenant_id, "csrfToken": csrf}
    return signed_in(db, account, member, new=False)


@router.post("/sign-out-all")
def sign_out_everywhere(ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    """Ends every app sign-in of this account (a lost phone included); each device must sign in again."""
    if not ctx.subject.startswith("account:"):
        fail("ROLE_ACCESS_DENIED", 403)
    memberships = select(Membership.id).where(Membership.subject == ctx.subject)
    db.execute(delete(LoginSession).where(LoginSession.membership_id.in_(memberships)))
    return {"signedOut": True}


@router.get("/account")
def whoami(ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    if not ctx.subject.startswith("account:"):
        return {"account": None, "tenantId": ctx.tenant_id}
    account = db.get(Account, ctx.subject.removeprefix("account:"))
    return {"account": {"id": account.id, "email": account.email, "name": account.name} if account else None,
            "tenantId": ctx.tenant_id}


@router.get("/workspaces", response_model=list[WorkspaceView])
def workspaces(ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    rows = db.execute(
        select(Membership, Organisation)
        .join(Organisation, Membership.tenant_id == Organisation.id)
        .where(Membership.subject == ctx.subject, Membership.active.is_(True))
        .order_by(Organisation.name, Organisation.id)
    )
    return [
        {"tenantId": org.id, "name": org.name, "role": member.role, "current": org.id == ctx.tenant_id}
        for member, org in rows
    ]


@router.post("/workspaces/select", response_model=AccountSession)
def select_workspace(data: WorkspaceSelection, request: Request, ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    if not request.headers.get("authorization", "").startswith("Bearer "):
        fail("AUTHENTICATION_REQUIRED", 401)
    account = db.get(Account, ctx.subject.removeprefix("account:")) if ctx.subject.startswith("account:") else None
    if not account:
        fail("ROLE_ACCESS_DENIED", 403)
    member = db.scalar(
        select(Membership).where(
            Membership.subject == ctx.subject, Membership.tenant_id == data.tenantId, Membership.active.is_(True),
        ).with_for_update()
    )
    if not member:
        fail("WORKSPACE_NOT_FOUND", 404)
    return signed_in(db, account, member, new=False)


@router.post("/sign-out")
def sign_out(request: Request, ctx=Depends(authenticate), db=Depends(get_db, scope="function")):
    bearer = request.headers.get("authorization", "")
    if bearer.startswith("Bearer "):
        session = db.get(LoginSession, digest(bearer[7:]))
        if session:
            db.delete(session)
    return {"signedOut": True}
