import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ["PAC_INSECURE_COOKIES"] = "1"

from app import create_app  # noqa: E402
from app.limiter import limiter  # noqa: E402


@pytest.fixture
def app(tmp_path):
    app = create_app({"DATABASE": str(tmp_path / "test.db"), "TESTING": True})
    limiter.enabled = False
    return app


class Client:
    def __init__(self, flask_client):
        self.c = flask_client

    def post(self, url, json=None):
        return self.c.post(url, json=json or {}, headers={"X-PAC-Request": "1"})

    def put(self, url, json=None):
        return self.c.put(url, json=json or {}, headers={"X-PAC-Request": "1"})

    def patch(self, url, json=None):
        return self.c.patch(url, json=json or {}, headers={"X-PAC-Request": "1"})

    def delete(self, url):
        return self.c.delete(url, headers={"X-PAC-Request": "1"})

    def get(self, url):
        return self.c.get(url)


@pytest.fixture
def client(app):
    return Client(app.test_client())


@pytest.fixture
def make_client(app):
    return lambda: Client(app.test_client())
