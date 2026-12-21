"""One server per data folder: a second server (or a second uvicorn worker) stops with a clear message."""

import os
import subprocess
import sys

import pytest

from walaa import ROOT
from walaa.core.lock import AlreadyRunning, DataLock


def test_a_second_lock_on_the_same_folder_is_refused(tmp_path):
    first = DataLock(tmp_path / "server.lock").acquire()
    with pytest.raises(AlreadyRunning) as err:
        DataLock(tmp_path / "server.lock").acquire()
    assert str(os.getpid()) in str(err.value) and "WALAA_DATA" in str(err.value)
    first.release()
    DataLock(tmp_path / "server.lock").acquire().release()  # free again


def test_another_process_is_refused_and_the_lock_goes_with_the_process(tmp_path):
    code = (
        "import sys; from walaa.core.lock import DataLock, AlreadyRunning\n"
        "try:\n    DataLock(sys.argv[1]).acquire(); print('got it')\n"
        "except AlreadyRunning as e:\n    print('refused', e)\n"
    )
    lock = DataLock(tmp_path / "server.lock").acquire()
    run = lambda: (
        subprocess.run(  # noqa: E731
            [sys.executable, "-c", code, str(tmp_path / "server.lock")], cwd=ROOT, capture_output=True, text=True, timeout=60
        ).stdout
    )
    out = run()
    assert out.startswith("refused") and f"process {os.getpid()}" in out
    lock.release()
    assert run().startswith("got it")  # the child ended, so its lock is gone too
    assert run().startswith("got it")


def test_the_server_takes_the_lock_while_it_runs(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    import walaa
    from walaa.web import server

    monkeypatch.setattr(walaa, "DATA", tmp_path)
    monkeypatch.setenv("WALAA_SCHEDULER", "0")
    assert not server.scheduler_wanted()
    with TestClient(server.app, base_url="http://localhost:4317"):
        assert server.STATE["scheduler"] is None
        with pytest.raises(AlreadyRunning):
            DataLock(tmp_path / "server.lock").acquire()
        with pytest.raises(AlreadyRunning):  # a second server on the same folder doesn't start
            with TestClient(server.app, base_url="http://localhost:4317"):
                pass
    DataLock(tmp_path / "server.lock").acquire().release()
