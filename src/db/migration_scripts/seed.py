from . import OldRefToNewId
from .connections import fetch_id, get_postgres_cursor
from .models import Material
from .secrets import (
    CONFIGURATION,
    DELIVERY_METHODS,
    PRINTERS,
    RENAMED_RAW_MATERIALS,
    SEED_OTHER_MATERIALS,
    SEED_ROUND_MATERIAL_WIDTHS,
    SHAPES,
    USERS,
)


def seed_configuration():
    columns = ", ".join(f'"{column}"' for column in CONFIGURATION)
    placeholders = ", ".join(["%s"] * len(CONFIGURATION))
    with get_postgres_cursor() as cursor:
        cursor.execute(
            f"INSERT INTO configuration ({columns}) VALUES ({placeholders})",
            tuple(CONFIGURATION.values()),
        )


def seed_shapes():
    with get_postgres_cursor() as cursor:
        for shape in SHAPES:
            cursor.execute('INSERT INTO shape ("name") VALUES (%s)', (shape.name,))


def seed_delivery_methods():
    with get_postgres_cursor() as cursor:
        for delivery_method in DELIVERY_METHODS:
            cursor.execute(
                'INSERT INTO delivery_method ("name") VALUES (%s)',
                (delivery_method.name,),
            )


def seed_printers():
    with get_postgres_cursor() as cursor:
        for printer in PRINTERS:
            cursor.execute(
                'INSERT INTO printer ("name", "address", "kind", "shareName", "username", "password", '
                '"labelWidthMm", "labelLengthMm", "forTags") VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)',
                (
                    printer.name,
                    printer.address,
                    printer.kind,
                    printer.share_name,
                    printer.username,
                    printer.password,
                    printer.label_width_mm,
                    printer.label_length_mm,
                    printer.for_tags,
                ),
            )


def seed_users():
    with get_postgres_cursor() as cursor:
        # A refresh restores the Usuarios of the previous database first, so the ones the Backoffice deleted or changed
        # must not come back
        cursor.execute('SELECT 1 FROM "user" LIMIT 1')
        if cursor.fetchone() is not None:
            return
        for user in USERS:
            cursor.execute('INSERT INTO "user" ("name", "ip") VALUES (%s, %s)', (user.name, user.ip))


def seed_materials(migrated_raw_materials: OldRefToNewId) -> list[Material]:
    materials: list[Material] = []
    with get_postgres_cursor() as cursor:
        raw_material_ids_by_name = {
            RENAMED_RAW_MATERIALS.get(quality, quality): raw_material_id
            for quality, raw_material_id in migrated_raw_materials.items()
        }
        for name, raw_material_id in raw_material_ids_by_name.items():
            for width in SEED_ROUND_MATERIAL_WIDTHS.get(name, []):
                materials.append(insert_material(cursor, width, 1, raw_material_id))
        for material in SEED_OTHER_MATERIALS:
            materials.append(insert_material(cursor, material.width, material.shapeId, material.rawMaterialId))
    return materials


def insert_material(cursor, width: int, shape_id: int, raw_material_id: int) -> Material:
    cursor.execute(
        'INSERT INTO material ("width", "shapeId", "rawMaterialId") VALUES (%s, %s, %s) RETURNING id',
        (width, shape_id, raw_material_id),
    )
    return Material(
        id=fetch_id(cursor),
        width=width,
        shapeId=shape_id,
        rawMaterialId=raw_material_id,
    )
