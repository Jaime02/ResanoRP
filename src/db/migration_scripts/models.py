from dataclasses import dataclass
from datetime import date


@dataclass
class Shape:
    name: str


@dataclass
class DeliveryMethod:
    name: str


@dataclass
class Printer:
    name: str
    address: str
    # The values of PrinterKind in src/types/printer.ts
    kind: str = "ipp"
    share_name: str | None = None
    username: str | None = None
    password: str | None = None
    label_width_mm: int | None = None
    label_length_mm: int | None = None
    # Part tags are only offered the printers for tags
    for_tags: bool = False


@dataclass
class User:
    name: str
    ip: str


@dataclass
class Machine:
    name: str
    min_diameter: int | None = None
    max_diameter: int | None = None


@dataclass
class PartPrice:
    # Articulo reference and old Cliente id, as in Prisma
    reference: str
    price: float
    quantity: int | None = None
    created_at: date | None = None
    client_id: int | None = None


@dataclass
class BaseMaterial:
    width: int
    shapeId: int
    rawMaterialId: int


@dataclass(kw_only=True)
class Material(BaseMaterial):
    id: int
