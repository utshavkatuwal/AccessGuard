#!/usr/bin/env python3
"""User-space PostgreSQL lifecycle for AccessGuard development.

Runs a real PostgreSQL server entirely in user space (binaries shipped with the
`pgserver` package) — no system packages, no sudo, no systemd. The cluster lives
in ~/.local/share/accessguard-pg and listens on 127.0.0.1:5432 with SCRAM auth.

Commands:
    init        One-time cluster initialization + accessguard database/role creation
                (refuses to touch an existing cluster) and writes backend/.env.
    start       Start the server if it is not already running.
    stop        Stop the server.
    status      Show whether the server is running and reachable.
    ensure      Idempotently start an initialized cluster (for scripts/tests).
    ensure-db   Create a database if it does not exist (uses DATABASE_URL).

Typical flow:
    uv run scripts/dev_db.py init
    uv run scripts/dev_db.py start
    uv run alembic upgrade head
"""

from __future__ import annotations

import argparse
import os
import pathlib
import secrets
import socket
import subprocess
import sys
import time

PGUSER = "postgres"
APP_USER = "accessguard_user"
APP_DB = "accessguard"
DEFAULT_PORT = 5432
PG_VERSION = "16.2"


def _pgserver_base() -> pathlib.Path:
    try:
        import pgserver
    except ImportError:  # pragma: no cover
        sys.exit(
            "The 'pgserver' package is required for user-space PostgreSQL.\n"
            "Install backend dev dependencies first:\n"
            "    cd backend && uv venv --python 3.12 && uv pip install -e '.[dev]'"
        )
    return pathlib.Path(pgserver.__file__).parent / "pginstall"


def bin_dir() -> pathlib.Path:
    return _pgserver_base() / "bin"


def lib_dir() -> pathlib.Path:
    return _pgserver_base() / "lib"


def pg_env() -> dict[str, str]:
    env = dict(os.environ)
    env["LD_LIBRARY_PATH"] = str(lib_dir())
    return env


def data_dir() -> pathlib.Path:
    xdg = os.environ.get("XDG_DATA_HOME")
    root = pathlib.Path(xdg) if xdg else pathlib.Path.home() / ".local" / "share"
    return root / "accessguard-pg"


def port() -> int:
    return int(os.environ.get("AG_PG_PORT", str(DEFAULT_PORT)))


def backend_dir() -> pathlib.Path:
    return pathlib.Path(__file__).resolve().parent.parent


def admin_password_file() -> pathlib.Path:
    return data_dir() / ".admin_password"


def _run(*args: str, check: bool = True) -> subprocess.CompletedProcess:
    result = subprocess.run(args, check=False, capture_output=True, text=True,
                            env=pg_env())
    if check and result.returncode != 0:
        sys.stderr.write(result.stdout or "")
        sys.stderr.write(result.stderr or "")
        raise subprocess.CalledProcessError(result.returncode, args)
    return result


def initialized() -> bool:
    return (data_dir() / "PG_VERSION").exists()


def server_running() -> bool:
    if not initialized():
        return False
    result = subprocess.run(
        [str(bin_dir() / "pg_ctl"), "-D", str(data_dir()), "status"],
        capture_output=True,
        text=True,
        env=pg_env(),
    )
    return result.returncode == 0


def port_open() -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(1.0)
        return sock.connect_ex(("127.0.0.1", port())) == 0


def connect(dbname: str, user: str, password: str):
    import psycopg

    return psycopg.connect(
        host="127.0.0.1",
        port=port(),
        dbname=dbname,
        user=user,
        password=password,
        autocommit=True,
    )


def read_admin_password() -> str:
    return admin_password_file().read_text().strip()


def write_env(database_url: str, session_secret: str) -> pathlib.Path:
    """Create backend/.env from the example, or update DATABASE_URL/SESSION_SECRET."""
    env_path = backend_dir() / ".env"
    example = (backend_dir() / ".env.example").read_text()
    if env_path.exists():
        lines = []
        seen_url = seen_secret = False
        for line in env_path.read_text().splitlines():
            if line.startswith("DATABASE_URL="):
                lines.append(f"DATABASE_URL={database_url}")
                seen_url = True
            elif line.startswith("SESSION_SECRET="):
                lines.append(f"SESSION_SECRET={session_secret}")
                seen_secret = True
            else:
                lines.append(line)
        if not seen_url:
            lines.append(f"DATABASE_URL={database_url}")
        if not seen_secret:
            lines.append(f"SESSION_SECRET={session_secret}")
        env_path.write_text("\n".join(lines) + "\n")
    else:
        env_path.write_text(
            example.replace(
                "postgresql+psycopg://accessguard_user:CHANGE_ME@localhost:5432/accessguard",
                database_url,
            ).replace(
                "SESSION_SECRET=change_me_random_64_chars",
                f"SESSION_SECRET={session_secret}",
            )
        )
    return env_path


def cmd_init(_args: argparse.Namespace) -> int:
    if initialized():
        print(f"Cluster already exists at {data_dir()} — completing any "
              "missing initialization steps (never overwriting it).")
        if not admin_password_file().exists():
            print("Admin password file missing; cannot verify cluster ownership.")
            print(f"Expected: {admin_password_file()}")
            return 1
        ensure_sock_dir()
        if not server_running():
            print("Starting server …")
            _run(str(bin_dir() / "pg_ctl"), "-D", str(data_dir()),
                 "-l", str(data_dir() / "server.log"), "-w", "start")
    else:
        data = data_dir()
        data.parent.mkdir(parents=True, exist_ok=True)
        # initdb requires a nonexistent or empty target directory: keep the
        # password file outside the cluster directory.
        admin_pw = secrets.token_urlsafe(24)
        pwfile = data.parent / f".{data.name}-init-password"
        pwfile.write_text(admin_pw + "\n")
        pwfile.chmod(0o600)

        print(f"Initializing PostgreSQL cluster in {data} …")
        try:
            _run(
                str(bin_dir() / "initdb"),
                "-D", str(data),
                "-U", PGUSER,
                "-A", "scram-sha-256",
                "--pwfile", str(pwfile),
                "-E", "UTF8",
            )
        finally:
            pwfile.unlink(missing_ok=True)

        conf = data / "postgresql.conf"
        conf.write_text(
            conf.read_text()
            + f"\n# AccessGuard dev settings\nlisten_addresses = 'localhost'\n"
            + f"port = {port()}\n"
            + f"unix_socket_directories = '{data / 'sock'}'\n"
        )
        (data / "sock").mkdir(exist_ok=True)
        admin_password_file().write_text(admin_pw + "\n")
        admin_password_file().chmod(0o600)

        print("Starting server …")
        _run(str(bin_dir() / "pg_ctl"), "-D", str(data), "-l", str(data / "server.log"),
             "-w", "start")

    admin_pw = read_admin_password()
    app_pw = secrets.token_urlsafe(24)
    from psycopg import sql

    with connect("postgres", PGUSER, admin_pw) as conn:
        role_exists = conn.execute(
            "SELECT 1 FROM pg_roles WHERE rolname = %s", (APP_USER,)
        ).fetchone()
        if not role_exists:
            conn.execute(
                sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
                    sql.Identifier(APP_USER), sql.Literal(app_pw)
                )
            )
            conn.execute(f"ALTER ROLE {APP_USER} CREATEDB")
        db_exists = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (APP_DB,)
        ).fetchone()
        if not db_exists:
            conn.execute(f"CREATE DATABASE {APP_DB} OWNER {APP_USER}")

    if role_exists:
        # Re-running init on an existing cluster: keep the password already
        # recorded in .env rather than rotating it silently.
        print(f"✔ Role {APP_USER} and database {APP_DB} already present")
        if not (backend_dir() / ".env").exists():
            print("⚠ backend/.env is missing but the role exists, so the password "
                  "cannot be recovered. Recreate it with:\n"
                  "    psql -U postgres -c \"ALTER ROLE accessguard_user "
                  "PASSWORD 'new_password'\" and write DATABASE_URL yourself.")
    else:
        database_url = (
            f"postgresql+psycopg://{APP_USER}:{app_pw}@localhost:{port()}/{APP_DB}"
        )
        env_path = write_env(database_url, secrets.token_hex(32))
        print(f"✔ Role {APP_USER} and database {APP_DB} created (CREATEDB granted)")
        print(f"✔ {env_path} written with a generated DATABASE_URL password")

    print(f"✔ Server running on 127.0.0.1:{port()}")
    print()
    print("Next: cd backend && uv run alembic upgrade head")
    return 0


def ensure_sock_dir() -> None:
    (data_dir() / "sock").mkdir(exist_ok=True)


def cmd_start(_args: argparse.Namespace) -> int:
    if not initialized():
        print("No cluster found. Run: uv run scripts/dev_db.py init")
        return 1
    if server_running():
        print(f"Already running on 127.0.0.1:{port()}")
        return 0
    ensure_sock_dir()
    print("Starting PostgreSQL …")
    _run(str(bin_dir() / "pg_ctl"), "-D", str(data_dir()),
         "-l", str(data_dir() / "server.log"), "-w", "start")
    print(f"✔ Running on 127.0.0.1:{port()}")
    return 0


def cmd_stop(_args: argparse.Namespace) -> int:
    if not initialized():
        print("No cluster found.")
        return 1
    if not server_running():
        print("Not running.")
        return 0
    _run(str(bin_dir() / "pg_ctl"), "-D", str(data_dir()), "-m", "fast", "stop")
    print("✔ Stopped")
    return 0


def cmd_status(_args: argparse.Namespace) -> int:
    if not initialized():
        print(f"Not initialized (expected cluster at {data_dir()})")
        return 1
    running = server_running()
    reachable = port_open()
    print(f"Cluster:   {data_dir()}")
    print(f"Process:   {'running' if running else 'stopped'}")
    print(f"TCP 127.0.0.1:{port()}: {'accepting connections' if reachable else 'closed'}")
    return 0 if (running and reachable) else 1


def cmd_ensure(_args: argparse.Namespace) -> int:
    if not initialized():
        print("No cluster found. Run: uv run scripts/dev_db.py init")
        return 1
    if server_running() and port_open():
        return 0
    if server_running() and not port_open():
        # Process exists but port is not ready yet — wait briefly.
        for _ in range(20):
            if port_open():
                return 0
            time.sleep(0.25)
        print("Server process is running but the port never opened.")
        return 1
    ensure_sock_dir()
    _run(str(bin_dir() / "pg_ctl"), "-D", str(data_dir()),
         "-l", str(data_dir() / "server.log"), "-w", "start")
    for _ in range(20):
        if port_open():
            return 0
        time.sleep(0.25)
    print("Server did not come up. Check the server log:")
    print(f"  {data_dir() / 'server.log'}")
    return 1


def cmd_ensure_db(args: argparse.Namespace) -> int:
    """Create a database (e.g. accessguard_test) if it does not exist."""
    url = os.environ.get("DATABASE_URL")
    if not url:
        env_path = backend_dir() / ".env"
        if not env_path.exists():
            print("DATABASE_URL not set and backend/.env missing.")
            return 1
        for line in env_path.read_text().splitlines():
            if line.startswith("DATABASE_URL="):
                url = line.split("=", 1)[1].strip()
                break
    # Parse: postgresql+psycopg://user:pass@host:port/dbname
    import re

    match = re.match(r"^[a-z+]+://([^:]+):([^@]+)@([^:/]+):(\d+)/(.+)$", url)
    if not match:
        print(f"Could not parse DATABASE_URL: {url}")
        return 1
    user, password, host, db_port, dbname = match.groups()
    import psycopg

    with psycopg.connect(
        host=host, port=int(db_port), dbname="postgres", user=user,
        password=password, autocommit=True,
    ) as conn:
        exists = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (args.name,)
        ).fetchone()
        if exists:
            print(f"Database '{args.name}' already exists.")
            return 0
        conn.execute(f'CREATE DATABASE "{args.name}" OWNER {user}')
    print(f"✔ Created database '{args.name}'")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init", help="One-time cluster + database initialization")
    sub.add_parser("start", help="Start the server")
    sub.add_parser("stop", help="Stop the server")
    sub.add_parser("status", help="Show server status")
    sub.add_parser("ensure", help="Start if not running (idempotent)")
    p_db = sub.add_parser("ensure-db", help="Create a database if missing")
    p_db.add_argument("name", help="Database name (e.g. accessguard_test)")

    args = parser.parse_args()
    handlers = {
        "init": cmd_init,
        "start": cmd_start,
        "stop": cmd_stop,
        "status": cmd_status,
        "ensure": cmd_ensure,
        "ensure-db": cmd_ensure_db,
    }
    return handlers[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
