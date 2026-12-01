"""The landing page's "find the right OBD for you": public, no account needed.

Anyone can call it, and each call fetches a page and asks a free model, so it is rate limited per visitor and in
total per day (in memory: the hosted API is one process).
"""

import threading
import time
from collections import deque

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from yazzy.modules.identity.policy import fail
from yazzy.modules.obd_finder import service
from yazzy.modules.obd_finder.catalog import ADAPTERS
from yazzy.modules.obd_finder.page import TO_EUR, UnsafeUrl, fetch, price_from_text

router = APIRouter(prefix="/api/v1/obd-finder")

PER_VISITOR = 8
VISITOR_WINDOW_SECONDS = 600
PER_DAY = 400
_lock = threading.Lock()
_visitors: dict[str, deque] = {}
_day: deque = deque()


class FinderInput(BaseModel):
    url: str = Field(min_length=8, max_length=2000)
    price: str | None = Field(default=None, max_length=40)
    language: str = Field(default="en", max_length=5)


def allow(visitor: str, now: float | None = None) -> bool:
    now = time.time() if now is None else now
    with _lock:
        while _day and now - _day[0] > 86_400:
            _day.popleft()
        calls = _visitors.setdefault(visitor, deque())
        while calls and now - calls[0] > VISITOR_WINDOW_SECONDS:
            calls.popleft()
        if len(calls) >= PER_VISITOR or len(_day) >= PER_DAY:
            return False
        calls.append(now)
        _day.append(now)
        if len(_visitors) > 5000:
            for key in [k for k, v in _visitors.items() if not v][:2500]:
                _visitors.pop(key, None)
        return True


@router.get("/adapters")
def adapters():
    """The catalogue, cheapest first, for the page to show before anything is checked."""
    return [a.public() for a in sorted(ADAPTERS, key=lambda a: a.price_eur) if a.fits_yazzy]


@router.post("/evaluate")
async def evaluate(body: FinderInput, request: Request):
    visitor = request.client.host if request.client else "unknown"
    if not allow(visitor):
        fail("FINDER_BUSY", 429)
    try:
        page = await fetch(body.url)
    except UnsafeUrl as error:
        fail(str(error), 422)
    price_eur = page.price_eur
    if body.price and body.price.strip():
        amount, currency = price_from_text(body.price)
        if amount is not None:
            rate = TO_EUR.get(currency or "EUR")
            page.price, page.currency = amount, currency or "EUR"
            price_eur = round(amount * rate, 2) if rate else None
    return await service.evaluate(page, body.language, price_eur)
