"""One Walaa server per data folder.

Two servers on the same data folder (or uvicorn started with --workers 2) would each
run the scheduled skills and each answer Telegram, so a skill would run twice. The
server holds a lock on data/server.lock while it runs; a second one stops with a
clear message instead. The operating system drops the lock when the process ends,
even after a crash, so there is never a stale lock to clean up."""

import os
import sys
from pathlib import Path

# Windows locks a byte range that other processes can't even read: lock a byte past the
# process id written at the start, so the message can still say who holds it.
LOCK_AT = 1024


class AlreadyRunning(RuntimeError):
    pass


class DataLock:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.file = None

    def acquire(self) -> "DataLock":
        self.path.parent.mkdir(parents=True, exist_ok=True)
        f = open(self.path, "a+", encoding="utf-8")  # noqa: SIM115 (kept open while the server runs)
        try:
            if sys.platform == "win32":
                import msvcrt

                f.seek(LOCK_AT)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            f.close()
            other = self.owner()
            raise AlreadyRunning(
                f"Another Walaa server{f' (process {other})' if other else ''} is already using {self.path.parent}. "
                "Stop it first, or give this one its own folder with WALAA_DATA. "
                "Walaa runs as one process: don't start uvicorn with --workers above 1."
            ) from None
        f.seek(0)
        f.truncate()
        f.write(str(os.getpid()))
        f.flush()
        self.file = f
        return self

    def owner(self) -> str:
        try:
            return self.path.read_text(encoding="utf-8").strip()[:12]
        except OSError:
            return ""

    def release(self) -> None:
        if not self.file:
            return
        try:
            if sys.platform == "win32":
                import msvcrt

                self.file.seek(LOCK_AT)
                msvcrt.locking(self.file.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(self.file.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        self.file.close()
        self.file = None
