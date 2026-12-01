"""Read a shop's product page for the OBD finder: its title, price and text.

The address comes from anyone on the internet, so the fetch is guarded: http(s) on the default ports only, every
address the host resolves to (and every redirect's) must be public, at most 4 redirects, a short timeout and a size
cap. Many shops refuse automated visitors; then the finder works from the words in the link and the price the visitor
typed, which the result says.
"""

import asyncio
import ipaddress
import json
import re
import socket
from dataclasses import dataclass, field
from html.parser import HTMLParser
from urllib.parse import unquote, urljoin, urlsplit

import httpx

TIMEOUT_SECONDS = 7.0
MAX_BYTES = 1_500_000
MAX_REDIRECTS = 4
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0 Safari/537.36 YazzyOBDFinder/1.0"
)
# Rough rates to compare prices; never shown as exact.
TO_EUR = {"EUR": 1.0, "BGN": 0.5113, "USD": 0.92, "GBP": 1.17, "PLN": 0.23, "RON": 0.2, "CHF": 1.04}
SYMBOLS = {"€": "EUR", "$": "USD", "£": "GBP", "лв": "BGN", "zł": "PLN", "lei": "RON"}


class UnsafeUrl(ValueError):
    pass


@dataclass
class Page:
    url: str
    title: str = ""
    description: str = ""
    text: str = ""
    price: float | None = None
    currency: str | None = None
    fetched: bool = False
    problem: str = ""
    extra: dict = field(default_factory=dict)

    @property
    def price_eur(self) -> float | None:
        if self.price is None:
            return None
        rate = TO_EUR.get((self.currency or "EUR").upper())
        return round(self.price * rate, 2) if rate else None


def check_url(raw: str) -> str:
    url = raw.strip()
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise UnsafeUrl("NOT_A_WEB_ADDRESS")
    if parts.username or parts.password:
        raise UnsafeUrl("NOT_A_WEB_ADDRESS")
    if parts.port not in (None, 80, 443):
        raise UnsafeUrl("PORT_NOT_ALLOWED")
    if len(url) > 2000:
        raise UnsafeUrl("ADDRESS_TOO_LONG")
    return url


async def check_host(host: str) -> None:
    """Refuse hosts that are, or resolve to, private, loopback, link-local or otherwise non-public addresses."""
    try:
        literal = ipaddress.ip_address(host.strip("[]"))
        addresses = [literal]
    except ValueError:
        try:
            infos = await asyncio.get_running_loop().getaddrinfo(
                host, None, type=socket.SOCK_STREAM
            )
        except socket.gaierror as error:
            raise UnsafeUrl("HOST_NOT_FOUND") from error
        addresses = [ipaddress.ip_address(info[4][0]) for info in infos]
    if not addresses or any(not a.is_global or a.is_multicast for a in addresses):
        raise UnsafeUrl("HOST_NOT_ALLOWED")


async def fetch(url: str, client: httpx.AsyncClient | None = None) -> Page:
    """The page behind `url`, or a Page that says why it could not be read. Raises UnsafeUrl for refused addresses."""
    url = check_url(url)
    page = Page(url=url)
    own = client is None
    client = client or httpx.AsyncClient(timeout=TIMEOUT_SECONDS, follow_redirects=False)
    try:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            await check_host(urlsplit(current).hostname or "")
            async with client.stream(
                "GET",
                current,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "text/html,application/xhtml+xml",
                    "Accept-Language": "en,bg;q=0.8",
                },
            ) as response:
                if response.is_redirect:
                    current = check_url(urljoin(current, response.headers.get("location", "")))
                    continue
                if response.status_code >= 400:
                    page.problem = f"HTTP {response.status_code}"
                    return page
                kind = response.headers.get("content-type", "")
                if "html" not in kind and "text" not in kind:
                    page.problem = "NOT_A_WEB_PAGE"
                    return page
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > MAX_BYTES:
                        break
                encoding = response.encoding or "utf-8"
                read(page, body.decode(encoding, errors="replace"))
                page.fetched = True
                return page
        page.problem = "TOO_MANY_REDIRECTS"
        return page
    except httpx.HTTPError as error:
        page.problem = type(error).__name__
        return page
    finally:
        if own:
            await client.aclose()


class _Reader(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "template", "head"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ""
        self.ld: list[str] = []
        self.chunks: list[str] = []
        self._skip = 0
        self._in_title = False
        self._in_ld = False
        self.itemprop_price: str | None = None

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta":
            key = (a.get("property") or a.get("name") or a.get("itemprop") or "").lower()
            if key and "content" in a:
                self.meta.setdefault(key, a["content"])
        elif tag == "title":
            self._in_title = True
        elif tag == "script" and "ld+json" in a.get("type", ""):
            self._in_ld = True
            self.ld.append("")
        if a.get("itemprop") == "price" and self.itemprop_price is None:
            self.itemprop_price = a.get("content") or None
        if tag in self.SKIP:
            self._skip += 1

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        if tag == "script":
            self._in_ld = False
        if tag in self.SKIP and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif self._in_ld:
            self.ld[-1] += data
        elif not self._skip and data.strip():
            self.chunks.append(data.strip())


def _offer_price(node) -> tuple[float | None, str | None]:
    """The first price in JSON-LD (Product → offers), searched depth-first."""
    if isinstance(node, list):
        for item in node:
            found = _offer_price(item)
            if found[0] is not None:
                return found
    elif isinstance(node, dict):
        for key in ("price", "lowPrice"):
            if key in node:
                value = parse_number(str(node[key]))
                if value is not None:
                    return value, node.get("priceCurrency")
        for value in node.values():
            if isinstance(value, dict | list):
                found = _offer_price(value)
                if found[0] is not None:
                    return found
    return None, None


def parse_number(text: str) -> float | None:
    """`24,99`, `1.299,00`, `1,299.00` and `24.99` all read as numbers."""
    match = re.search(r"\d[\d\s.,]*", text)
    if not match:
        return None
    raw = match.group(0).strip().replace(" ", "").replace(" ", "")
    if "," in raw and "." in raw:
        raw = (
            raw.replace(".", "").replace(",", ".")
            if raw.rfind(",") > raw.rfind(".")
            else raw.replace(",", "")
        )
    elif "," in raw:
        head, _, tail = raw.rpartition(",")
        raw = head.replace(",", "") + "." + tail if len(tail) <= 2 else raw.replace(",", "")
    try:
        value = float(raw.rstrip("."))
    except ValueError:
        return None
    return value if 0 < value < 100_000 else None


def read(page: Page, html: str) -> None:
    reader = _Reader()
    try:
        reader.feed(html)
    except Exception:  # noqa: BLE001 - a broken page still gives what was read so far
        pass
    meta = reader.meta
    title = " ".join((meta.get("og:title") or reader.title or "").split())
    # "Product name : Amazon.de: Automotive" / "Product | Shop": keep the product part.
    head = re.split(r"\s+[|:–—]\s+", title)[0]
    page.title = (head if len(head) >= 8 else title)[:300]
    page.description = " ".join(
        (meta.get("og:description") or meta.get("description") or "").split()
    )[:600]
    page.text = " ".join(" ".join(reader.chunks).split())[:4000]
    price, currency = None, None
    for block in reader.ld:
        try:
            price, currency = _offer_price(json.loads(block))
        except ValueError:
            continue
        if price is not None:
            break
    if price is None:
        for key in ("product:price:amount", "og:price:amount", "price"):
            if key in meta:
                price = parse_number(meta[key])
                currency = meta.get("product:price:currency") or meta.get("og:price:currency")
                if price is not None:
                    break
    if price is None and reader.itemprop_price:
        price = parse_number(reader.itemprop_price)
    page.price, page.currency = price, (currency or "").upper() or None


def words_in_link(url: str) -> str:
    """What the address itself says, e.g. `/vgate-icar-pro-bluetooth-4-0/dp/B06XGB4873` → its words."""
    parts = urlsplit(url)
    words = re.split(r"[/\-_+.]+", unquote(parts.path))
    return " ".join(
        w for w in words if w and not re.fullmatch(r"[A-Z0-9]{8,}|\d+|html?|dp|p|products?", w)
    )[:300]


def price_from_text(text: str) -> tuple[float | None, str | None]:
    """A price written with a currency, as a visitor would type it: `24,99 €`, `$19.99`, `45 лв`."""
    for symbol, code in SYMBOLS.items():
        if symbol in text:
            return parse_number(text), code
    for code in TO_EUR:
        if code.lower() in text.lower():
            return parse_number(text), code
    return parse_number(text), None
