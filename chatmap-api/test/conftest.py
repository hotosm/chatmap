import os
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

import db
from settings import (
    CHATMAP_DB_HOST,
    CHATMAP_DB_PASSWORD,
    CHATMAP_DB_PORT,
    CHATMAP_DB_USER,
)

TEST_DATABASE_NAME = os.getenv("CHATMAP_TEST_DB", "chatmap_test")
API_ROOT = Path(__file__).resolve().parent.parent
START_POSTGRES_COMMAND = "docker compose -f compose.dev.yml up -d chatmap-db"


def _url_of(database_name: str) -> URL:
    return URL.create(
        "postgresql",
        username=CHATMAP_DB_USER,
        password=CHATMAP_DB_PASSWORD,
        host=CHATMAP_DB_HOST,
        port=int(CHATMAP_DB_PORT),
        database=database_name,
    )


def _refuse_a_database_not_named_for_tests(database_name: str) -> None:
    if not database_name.endswith("_test"):
        pytest.fail(f"The tests only run on a database whose name ends in '_test', not on '{database_name}'.")


def _create_test_database_if_missing(database_name: str) -> None:
    server = create_engine(_url_of("postgres"), isolation_level="AUTOCOMMIT")

    try:
        with server.connect() as connection:
            exists = connection.execute(
                text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": database_name},
            ).scalar()

            if not exists:
                connection.execute(text(f'CREATE DATABASE "{database_name}" TEMPLATE template_postgis'))
    except OperationalError as error:
        pytest.fail(
            f"Postgres does not answer at {CHATMAP_DB_HOST}:{CHATMAP_DB_PORT}. "
            f"Start it from the root of the repository with `{START_POSTGRES_COMMAND}`.\n{error}"
        )
    finally:
        server.dispose()


def _migrate_to_the_last_version(database_name: str) -> None:
    alembic_environment = {
        **os.environ,
        "CHATMAP_DB": database_name,
        "CHATMAP_DB_USER": CHATMAP_DB_USER,
        "CHATMAP_DB_PASSWORD": CHATMAP_DB_PASSWORD,
        "CHATMAP_DB_HOST": CHATMAP_DB_HOST,
        "CHATMAP_DB_PORT": str(CHATMAP_DB_PORT),
    }
    migration = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=API_ROOT, env=alembic_environment, capture_output=True, text=True,
    )

    if migration.returncode != 0:
        pytest.fail(f"Migrating the test database failed:\n{migration.stderr}")


@pytest.fixture(scope="session")
def test_database_engine():
    _refuse_a_database_not_named_for_tests(TEST_DATABASE_NAME)
    _create_test_database_if_missing(TEST_DATABASE_NAME)
    _migrate_to_the_last_version(TEST_DATABASE_NAME)

    engine = create_engine(_url_of(TEST_DATABASE_NAME))
    yield engine
    engine.dispose()


@pytest.fixture
def database_session(test_database_engine):
    connection = test_database_engine.connect()
    test_transaction = connection.begin()
    sessions_of_the_stores_before = dict(db.SessionLocal.kw)
    db.SessionLocal.configure(bind=connection, join_transaction_mode="create_savepoint")
    session = Session(bind=connection, join_transaction_mode="create_savepoint")

    try:
        yield session
    finally:
        session.close()
        db.SessionLocal.kw.clear()
        db.SessionLocal.kw.update(sessions_of_the_stores_before)
        test_transaction.rollback()
        connection.close()


def pytest_collection_modifyitems(items):
    for item in items:
        if "test_database_engine" in getattr(item, "fixturenames", ()):
            item.add_marker(pytest.mark.database)
