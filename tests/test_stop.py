"""python -m walaa stop: stops the process that holds this data folder's server lock, and only it."""

import subprocess
import sys
import time

import walaa
from walaa.__main__ import stop_server

HOLD = """
import sys, time
from pathlib import Path
from walaa.core.lock import DataLock
lock = DataLock(Path(sys.argv[1]) / "server.lock").acquire()
print("held", flush=True)
time.sleep(60)
"""


def test_nothing_running(tmp_path, monkeypatch):
    monkeypatch.setattr(walaa, "DATA", tmp_path)
    assert stop_server() == "Walaa isn't running."


def test_stops_the_lock_holder_only(tmp_path, monkeypatch):
    monkeypatch.setattr(walaa, "DATA", tmp_path)
    other = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])  # not Walaa: left alone
    server = subprocess.Popen([sys.executable, "-c", HOLD, str(tmp_path)], stdout=subprocess.PIPE, text=True)
    try:
        assert server.stdout.readline().strip() == "held"
        said = stop_server(wait_s=10)
        assert said.startswith("Walaa stopped (process ")  # the holder's id (a venv launcher has its own)
        server.wait(timeout=5)
        time.sleep(0.2)
        assert other.poll() is None
        assert stop_server() == "Walaa isn't running."
    finally:
        for p in (server, other):
            if p.poll() is None:
                p.kill()
