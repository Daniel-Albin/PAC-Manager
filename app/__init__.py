"""PAC — a zero-knowledge password manager for families.

All vault encryption happens in the browser. The server stores only
ciphertext, wrapped keys and an Argon2 hash of a key derived from the
master password. It never sees the master password or any vault data.
"""
import os
import secrets
from datetime import timedelta
from pathlib import Path

from flask import Flask, abort, request, send_from_directory

from .db import init_db
from .limiter import limiter

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"


def _load_secret_key(instance_path: Path) -> str:
    env = os.environ.get("PAC_SECRET_KEY")
    if env:
        return env
    key_file = instance_path / "secret_key"
    if key_file.exists():
        return key_file.read_text().strip()
    key = secrets.token_urlsafe(64)
    key_file.write_text(key)
    os.chmod(key_file, 0o600)
    return key


def create_app(config: dict | None = None) -> Flask:
    app = Flask(__name__, static_folder=None, instance_path=str(ROOT / "instance"))
    Path(app.instance_path).mkdir(parents=True, exist_ok=True)

    secure_cookies = os.environ.get("PAC_INSECURE_COOKIES") != "1"
    app.config.update(
        SECRET_KEY=_load_secret_key(Path(app.instance_path)),
        DATABASE=os.environ.get("PAC_DATABASE", str(Path(app.instance_path) / "pac.db")),
        SESSION_COOKIE_NAME="pac_session",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict",
        SESSION_COOKIE_SECURE=secure_cookies,
        PERMANENT_SESSION_LIFETIME=timedelta(days=14),
        MAX_CONTENT_LENGTH=8 * 1024 * 1024,
        RATELIMIT_STORAGE_URI=os.environ.get("PAC_RATELIMIT_STORAGE", "memory://"),
        RATELIMIT_HEADERS_ENABLED=True,
    )
    if config:
        app.config.update(config)

    init_db(app)
    limiter.init_app(app)

    from .api import api
    app.register_blueprint(api, url_prefix="/api")

    @app.before_request
    def csrf_guard():
        # State-changing API calls must carry a custom header. Browsers can't
        # attach custom headers cross-origin without a CORS preflight, which
        # we never grant, so this blocks cross-site request forgery.
        if request.path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
            if request.headers.get("X-PAC-Request") != "1":
                abort(403)

    @app.after_request
    def security_headers(resp):
        resp.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; "
            "img-src 'self' data:; connect-src 'self' https://api.pwnedpasswords.com; "
            "font-src 'self'; object-src 'none'; base-uri 'none'; "
            "form-action 'self'; frame-ancestors 'none'"
        )
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Referrer-Policy"] = "no-referrer"
        resp.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        resp.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        if secure_cookies:
            resp.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
        if request.path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        return resp

    @app.get("/")
    def landing():
        return send_from_directory(STATIC, "index.html")

    @app.get("/app")
    def web_app():
        return send_from_directory(STATIC, "app.html")

    @app.get("/static/<path:filename>")
    def static_files(filename):
        return send_from_directory(STATIC, filename)

    @app.get("/manifest.webmanifest")
    def manifest():
        return send_from_directory(STATIC, "manifest.webmanifest",
                                   mimetype="application/manifest+json")

    return app
