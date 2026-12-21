import os
import sys
import time
import threading
import unicodedata
from pathlib import Path
from sqlalchemy import create_engine, event, text
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from dotenv import load_dotenv
import logging

# Load environment variables
load_dotenv()

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parent.parent
ACTIVE_DB_POINTER = BACKEND_DIR / "active_db.txt"

# Get DATABASE_URL from environment variable
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./baseballvalues.db")

if DATABASE_URL and DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

_IS_SQLITE = DATABASE_URL.startswith("sqlite")
_swap_lock = threading.Lock()
_last_pointer_check: float = 0.0
_last_pointer_mtime: float = 0.0
_active_db_name: str = ""
_POINTER_CHECK_INTERVAL_SEC = 2.0


def _resolve_sqlite_path() -> Path:
    """Resolve active SQLite DB path using `active_db.txt` pointer (Blue-Green hot-swap)."""
    if ACTIVE_DB_POINTER.exists():
        try:
            target_name = ACTIVE_DB_POINTER.read_text(encoding="utf-8").strip()
            if target_name and "/" not in target_name and "\\" not in target_name:
                candidate = BACKEND_DIR / target_name
                if candidate.exists() and candidate.stat().st_size > 0:
                    return candidate
        except Exception as exc:
            logger.warning(f"Could not read {ACTIVE_DB_POINTER.name}: {exc}")
    # Fallback to DATABASE_URL filename
    raw_path = DATABASE_URL.replace("sqlite:///", "", 1)
    p = Path(raw_path)
    return p if p.is_absolute() else (BACKEND_DIR / p).resolve()


def fold_text(value: str | None) -> str:
    """Accent-insensitive lowercase folding for SQLite FOLD_TEXT() and Python queries."""
    if value is None:
        return ""
    decomposed = unicodedata.normalize("NFKD", str(value))
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


def _make_sqlite_engine(db_path: Path):
    eng = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
        echo=False,
    )

    @event.listens_for(eng, "connect")
    def _set_sqlite_pragmas(dbapi_conn, _connection_record):
        try:
            dbapi_conn.create_function("FOLD_TEXT", 1, fold_text)
        except Exception:
            pass
        cur = dbapi_conn.cursor()
        try:
            # Map the ~175 MB read-heavy DB into RAM for sub-ms concurrent reads
            cur.execute("PRAGMA temp_store = MEMORY")
            cur.execute("PRAGMA cache_size = -64000")
            cur.execute("PRAGMA mmap_size = 268435456")
            cur.execute("PRAGMA synchronous = NORMAL")
        except Exception:
            pass
        finally:
            cur.close()

    return eng


def get_active_db_version() -> str:
    """Return active SQLite snapshot filename + mtime (changes on Blue-Green hot-swap or in-place reload)."""
    if _IS_SQLITE:
        check_and_reload_sqlite()
        try:
            mtime = int((BACKEND_DIR / _active_db_name).stat().st_mtime)
            return f"{_active_db_name}:{mtime}"
        except OSError:
            return _active_db_name
    return "postgres"


def _cleanup_old_versioned_dbs(keep_names: set[str]) -> None:
    """Remove older versioned `baseballvalues_20*.db` and legacy `longball_20*.db` files (keeping active + 1 rollback copy)."""
    try:
        versioned = sorted(
            list(BACKEND_DIR.glob("baseballvalues_20*.db")) + list(BACKEND_DIR.glob("longball_20*.db")),
            key=lambda p: p.stem.split("_", 1)[1] if "_" in p.stem else p.name,
            reverse=True,
        )
        for old_file in versioned[2:]:
            if old_file.name in keep_names:
                continue
            try:
                old_file.unlink()
                logger.info(f"Cleaned up old SQLite snapshot: {old_file.name}")
            except OSError:
                pass  # Still draining an in-flight request; next swap will clean it
    except Exception:
        pass


# Create initial engine
if _IS_SQLITE:
    _initial_path = _resolve_sqlite_path()
    _active_db_name = _initial_path.name
    if ACTIVE_DB_POINTER.exists():
        try:
            _last_pointer_mtime = ACTIVE_DB_POINTER.stat().st_mtime
        except OSError:
            pass
    engine = _make_sqlite_engine(_initial_path)
else:
    # PostgreSQL settings
    engine = create_engine(
        DATABASE_URL,
        pool_size=5,
        max_overflow=10,
        pool_timeout=30,
        pool_pre_ping=True,
        pool_recycle=300,
    )

try:
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
        if _IS_SQLITE:
            logger.info(f"Successfully connected to local SQLite database ({_active_db_name})")
        else:
            logger.info("Successfully connected to PostgreSQL database")
except Exception as e:
    logger.error(f"Failed to connect to database: {e}")
    raise

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def check_and_reload_sqlite(force: bool = False) -> bool:
    """Hot-swap SQLite engine when `active_db.txt` points to a newer versioned DB file."""
    global engine, _last_pointer_check, _last_pointer_mtime, _active_db_name

    if not _IS_SQLITE:
        return False

    now = time.monotonic()
    if not force and (now - _last_pointer_check) < _POINTER_CHECK_INTERVAL_SEC:
        return False

    with _swap_lock:
        now = time.monotonic()
        if not force and (now - _last_pointer_check) < _POINTER_CHECK_INTERVAL_SEC:
            return False
        _last_pointer_check = now

        if not ACTIVE_DB_POINTER.exists():
            return False
        try:
            mtime = ACTIVE_DB_POINTER.stat().st_mtime
        except OSError:
            return False

        if not force and mtime == _last_pointer_mtime:
            return False

        new_path = _resolve_sqlite_path()
        if new_path.name == _active_db_name:
            _last_pointer_mtime = mtime
            return False

        try:
            new_engine = _make_sqlite_engine(new_path)
            with new_engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            old_engine = engine
            old_name = _active_db_name
            SessionLocal.configure(bind=new_engine)
            engine = new_engine
            _active_db_name = new_path.name
            _last_pointer_mtime = mtime
            logger.info(f"Hot-swapped SQLite database: {old_name} -> {_active_db_name}")
            try:
                old_engine.dispose()
            except Exception:
                pass
            _cleanup_old_versioned_dbs({_active_db_name})
            return True
        except Exception as exc:
            logger.error(f"SQLite hot-swap to {new_path.name} failed (staying on {_active_db_name}): {exc}")
            return False


def get_db():
    """Dependency for getting database sessions (checks for Blue-Green SQLite hot-swap)."""
    if _IS_SQLITE:
        check_and_reload_sqlite()
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_connection():
    """Test database connection"""
    try:
        db = SessionLocal()
        db.execute(text("SELECT 1"))
        logger.info("Successfully connected to the database")
        db.close()
        return True
    except Exception as e:
        logger.error(f"Failed to connect to the database: {e}")
        return False