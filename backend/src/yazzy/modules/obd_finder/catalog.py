"""OBD-II adapters the finder knows, for the landing page's "find the right OBD for you".

What matters most is that the adapter sleeps on its own when the car is off (auto-sleep / low-power), so it can stay
plugged in without draining the 12 V battery. After that: Bluetooth LE (the Yazzy recorder speaks BLE GATT only;
Classic Bluetooth and Wi-Fi are not supported), an open ELM327-style command set (not locked to one vendor's app),
and the lowest price.

Prices are typical marketplace prices in euros (AliExpress, Amazon EU), rounded; sellers and dates vary widely, so
they are only a guide for comparing. Sleep figures are the manufacturers' or sellers' claims, not measurements.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Adapter:
    id: str
    name: str
    aliases: tuple[str, ...]
    price_eur: int
    ble: bool
    auto_sleep: bool
    app_locked: bool
    sleep_note: str
    sleep_note_bg: str
    note_en: str
    note_bg: str
    url: str

    def public(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "priceEur": self.price_eur,
            "ble": self.ble,
            "autoSleep": self.auto_sleep,
            "appLocked": self.app_locked,
            "sleepNote": self.sleep_note,
            "sleepNoteBg": self.sleep_note_bg,
            "noteEn": self.note_en,
            "noteBg": self.note_bg,
            "url": self.url,
        }

    @property
    def fits_yazzy(self) -> bool:
        return self.ble and self.auto_sleep and not self.app_locked


ADAPTERS: tuple[Adapter, ...] = (
    Adapter(
        "vgate-icar-pro-ble",
        "Vgate iCar Pro BLE 4.0",
        ("icar pro", "icarpro", "vgate icar pro ble", "icar pro bluetooth 4.0"),
        18,
        True,
        True,
        False,
        "Sleeps about 30 min after the engine stops (manufacturer).",
        "Заспива около 30 мин след спиране на двигателя (производител).",
        "The adapter Yazzy is built around. Cheapest one that sleeps on its own.",
        "Адаптерът, с който е направен Yazzy. Най-евтиният, който сам заспива.",
        "https://www.vgatemall.com/products-detail/i-9/",
    ),
    Adapter(
        "veepeak-obdcheck-ble",
        "Veepeak OBDCheck BLE",
        ("obdcheck ble", "veepeak ble"),
        22,
        True,
        True,
        False,
        "Auto-sleep, around 12 mA asleep (seller figures).",
        "Автоматичен сън, около 12 mA в сън (данни на продавачи).",
        "Bluetooth LE only, works on iPhone and Android.",
        "Само Bluetooth LE, работи с iPhone и Android.",
        "https://www.veepeak.com/",
    ),
    Adapter(
        "veepeak-obdcheck-ble-plus",
        "Veepeak OBDCheck BLE+",
        ("obdcheck ble+", "obdcheck ble plus", "veepeak ble+", "veepeak ble plus"),
        28,
        True,
        True,
        False,
        "Auto-sleep, around 12 mA asleep (seller figures).",
        "Автоматичен сън, около 12 mA в сън (данни на продавачи).",
        "BLE plus Classic Bluetooth; a little dearer than the plain BLE.",
        "BLE и класически Bluetooth; малко по-скъп от обикновения BLE.",
        "https://www.veepeak.com/",
    ),
    Adapter(
        "vlinker-mc-plus",
        "Vgate vLinker MC+ (Bluetooth 4.0)",
        ("vlinker mc+", "vlinker mc plus", "vlinker mc"),
        30,
        True,
        True,
        False,
        "Sleeps 20 min after the car is off, about 3 mA asleep (seller figures).",
        "Заспива 20 мин след изключване на колата, около 3 mA в сън (данни на продавачи).",
        "Very low sleep draw and a fast chip; fine to leave plugged in.",
        "Много нисък разход в сън и бърз чип; може да стои включен постоянно.",
        "https://www.vgatemall.com/",
    ),
    Adapter(
        "vlinker-bm-plus",
        "Vgate vLinker BM+ (BMW)",
        ("vlinker bm+", "vlinker bm plus", "vlinker bm"),
        35,
        True,
        True,
        False,
        "Auto-sleep with low standby draw (manufacturer).",
        "Автоматичен сън с нисък разход в покой (производител).",
        "Made for BMW and MINI (BimmerCode, BimmerLink) and works as a normal OBD reader.",
        "Създаден за BMW и MINI (BimmerCode, BimmerLink) и работи като обикновен OBD четец.",
        "https://www.vgatemall.com/",
    ),
    Adapter(
        "obdlink-cx",
        "OBDLink CX",
        ("obdlink cx",),
        80,
        True,
        True,
        False,
        "BatterySaver sleep under 1 mA (manufacturer).",
        "Режим BatterySaver под 1 mA (производител).",
        "Premium BLE 5.1 reader with the lowest sleep draw; worth it only if price is no object.",
        "Премиум BLE 5.1 четец с най-нисък разход в сън; само ако цената няма значение.",
        "https://www.obdlink.com/products/obdlink-cx/",
    ),
    # Readers people often buy that do not suit Yazzy; listed so the finder can recognise them.
    Adapter(
        "generic-elm327-mini",
        "Generic ELM327 v1.5 / v2.1 mini",
        ("elm327", "elm 327", "v1.5", "v2.1", "mini bluetooth obd"),
        7,
        False,
        False,
        False,
        "No sleep: draws power the whole time it is plugged in.",
        "Не заспива: харчи ток през цялото време, докато е включен.",
        "Cheap clones: Classic Bluetooth, no sleep, often unreliable firmware.",
        "Евтини копия: класически Bluetooth, не заспиват, често с ненадежден фърмуер.",
        "",
    ),
    Adapter(
        "obdlink-mx-plus",
        "OBDLink MX+",
        ("obdlink mx+", "obdlink mx plus", "mx+"),
        110,
        False,
        True,
        False,
        "BatterySaver sleep (manufacturer).",
        "Режим BatterySaver (производител).",
        "Excellent but Classic Bluetooth (not BLE), and expensive.",
        "Отличен, но с класически Bluetooth (не BLE) и скъп.",
        "https://www.obdlink.com/",
    ),
    Adapter(
        "obdlink-lx",
        "OBDLink LX",
        ("obdlink lx",),
        60,
        False,
        True,
        False,
        "BatterySaver sleep (manufacturer).",
        "Режим BatterySaver (производител).",
        "Classic Bluetooth, Android only.",
        "Класически Bluetooth, само за Android.",
        "https://www.obdlink.com/",
    ),
    Adapter(
        "carista-evo",
        "Carista OBD2 EVO",
        ("carista",),
        35,
        True,
        True,
        True,
        "Sleeps when the car is off (manufacturer).",
        "Заспива, когато колата е изключена (производител).",
        "Works only with the Carista app.",
        "Работи само с приложението Carista.",
        "",
    ),
    Adapter(
        "bluedriver",
        "BlueDriver",
        ("bluedriver", "blue driver"),
        110,
        True,
        True,
        True,
        "Sleeps when the car is off (manufacturer).",
        "Заспива, когато колата е изключена (производител).",
        "Works only with the BlueDriver app, and costly.",
        "Работи само с приложението BlueDriver и е скъп.",
        "",
    ),
    Adapter(
        "fixd",
        "FIXD",
        ("fixd",),
        25,
        True,
        True,
        True,
        "Sleeps when the car is off (manufacturer).",
        "Заспива, когато колата е изключена (производител).",
        "Works only with the FIXD app, which sells a subscription.",
        "Работи само с приложението FIXD, което продава абонамент.",
        "",
    ),
)

BY_ID = {adapter.id: adapter for adapter in ADAPTERS}


def match(text: str) -> Adapter | None:
    """The catalogue adapter a product title names, preferring the longest (most specific) alias."""
    haystack = " ".join(text.lower().replace("-", " ").split())
    best: tuple[int, Adapter] | None = None
    for adapter in ADAPTERS:
        for alias in (adapter.name.lower(), *adapter.aliases):
            if alias in haystack and (best is None or len(alias) > best[0]):
                best = (len(alias), adapter)
    return best[1] if best else None


def better_than(
    price_eur: float | None, exclude: str | None = None, limit: int = 3
) -> list[Adapter]:
    """Adapters that suit Yazzy, cheapest first; with a price, only ones that cost no more than it when any do."""
    fitting = sorted(
        (a for a in ADAPTERS if a.fits_yazzy and a.id != exclude), key=lambda a: a.price_eur
    )
    if price_eur is not None:
        cheaper = [a for a in fitting if a.price_eur <= price_eur]
        if cheaper:
            return cheaper[:limit]
    return fitting[:limit]
