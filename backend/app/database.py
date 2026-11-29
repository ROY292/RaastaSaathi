"""Database setup and session management for RaastaSaathi."""

import os
from collections.abc import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


class Base(DeclarativeBase):
    """Base class that all database models inherit from."""


SessionLocal = sessionmaker(autocommit=False, autoflush=False)
engine = None


def configure_database(database_url: str | None = None) -> None:
    """Connect the application's session factory to the configured database."""
    global engine

    if engine is not None:
        engine.dispose()

    url = database_url or os.getenv("DATABASE_URL", "sqlite:///./raastasaathi.db")
    connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
    engine = create_engine(url, connect_args=connect_args)
    SessionLocal.configure(bind=engine)


def create_tables() -> None:
    """Create tables that do not already exist."""
    if engine is None:
        raise RuntimeError("Database engine has not been configured.")
    Base.metadata.create_all(bind=engine)
    _migrate_location_entrance_columns()
    _migrate_location_photo_columns()
    _migrate_landmark_photo_columns()


def _migrate_location_photo_columns() -> None:
    """Add optional location photo metadata to existing SQLite databases."""
    if engine is None or engine.dialect.name != "sqlite":
        return
    existing_columns = {column["name"] for column in inspect(engine).get_columns("locations")}
    with engine.begin() as connection:
        for column, column_type in (
            ("building_photo_path", "VARCHAR(100)"),
            ("building_photo_content_type", "VARCHAR(30)"),
            ("entrance_photo_path", "VARCHAR(100)"),
            ("entrance_photo_content_type", "VARCHAR(30)"),
        ):
            if column not in existing_columns:
                connection.execute(text(f"ALTER TABLE locations ADD COLUMN {column} {column_type}"))


def _migrate_location_entrance_columns() -> None:
    """Add nullable entrance columns for SQLite databases created before Milestone 4."""
    if engine is None or engine.dialect.name != "sqlite":
        return

    existing_columns = {column["name"] for column in inspect(engine).get_columns("locations")}
    with engine.begin() as connection:
        if "entrance_latitude" not in existing_columns:
            connection.execute(text("ALTER TABLE locations ADD COLUMN entrance_latitude FLOAT"))
        if "entrance_longitude" not in existing_columns:
            connection.execute(text("ALTER TABLE locations ADD COLUMN entrance_longitude FLOAT"))


def _migrate_landmark_photo_columns() -> None:
    """Allow existing landmark rows to remain valid when a photo is optional."""
    if engine is None or engine.dialect.name != "sqlite":
        return
    table_names = set(inspect(engine).get_table_names())
    legacy_table = "landmarks_before_optional_photo"
    if "landmarks" not in table_names and legacy_table not in table_names:
        return
    source_table = legacy_table if legacy_table in table_names else "landmarks"
    target_is_optional = False
    if "landmarks" in table_names:
        columns = {column["name"]: column for column in inspect(engine).get_columns("landmarks")}
        target_is_optional = columns["storage_key"]["nullable"] and columns["content_type"]["nullable"] and columns["file_size"]["nullable"]
        if target_is_optional and legacy_table not in table_names:
            return
    with engine.begin() as connection:
        if source_table == "landmarks":
            connection.execute(text(f"ALTER TABLE landmarks RENAME TO {legacy_table}"))
            target_is_optional = False
        # SQLite index names are global, so the old table's index must be removed
        # before SQLAlchemy creates the replacement table with the same index name.
        connection.execute(text("DROP INDEX IF EXISTS ix_landmarks_location_id"))
        if not target_is_optional:
            Base.metadata.tables["landmarks"].create(connection)
        connection.execute(text("""
            INSERT INTO landmarks (id, location_id, name, description, relationship_to_building, storage_key, content_type, file_size, created_at, updated_at)
            SELECT id, location_id, name, description, relationship_to_building, storage_key, content_type, file_size, created_at, updated_at
            FROM landmarks_before_optional_photo
        """))
        connection.execute(text("DROP TABLE landmarks_before_optional_photo"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_landmarks_location_id ON landmarks (location_id)"))


def get_db() -> Generator[Session, None, None]:
    """Provide one database session for each API request."""
    database = SessionLocal()
    try:
        yield database
    finally:
        database.close()


configure_database()
