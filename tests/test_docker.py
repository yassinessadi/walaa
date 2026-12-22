"""The container's health check must pass on a server with accounts: a proxy hides an unhealthy one."""

import re

from fastapi.testclient import TestClient

from walaa import ROOT
from walaa.core import accounts
from walaa.web import server


def checked_paths() -> list[str]:
    found = []
    for name in ("Dockerfile", "docker-compose.yml"):
        text = (ROOT / name).read_text(encoding="utf-8")
        found += re.findall(r"http://127\.0\.0\.1:4317(/[A-Za-z0-9_/.-]*)", text)
    return found


def test_the_health_check_answers_with_an_owner_and_public_hosts(monkeypatch):
    paths = checked_paths()
    assert len(paths) == 2  # the image's and the compose file's
    monkeypatch.setenv("WALAA_PUBLIC_HOSTS", "walaa.example.com")
    monkeypatch.setenv("WALAA_TRUST_PROXY", "1")
    accounts.add_user("owner1", "a long passphrase 7", "owner", "Owner")
    c = TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))
    for path in paths:
        assert c.get(path).status_code == 200, path
