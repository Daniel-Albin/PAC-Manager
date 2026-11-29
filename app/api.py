"""JSON API. Every vault payload arriving here is already encrypted by the client."""
import base64
import hashlib
import hmac
import io
import re
import secrets
import time
import uuid
from functools import wraps

import pyotp
import qrcode
import qrcode.image.svg
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from flask import Blueprint, current_app, g, jsonify, request, session

from .db import get_db
from .limiter import limiter

api = Blueprint("api", __name__)
ph = PasswordHasher()

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
B64_RE = re.compile(r"^[A-Za-z0-9+/=._-]+$")
MIN_ITERATIONS = 600_000
MAX_ITERATIONS = 5_000_000
MAX_BLOB = 64 * 1024
TRASH_DAYS = 30
LOCKOUT_THRESHOLD = 10
LOCKOUT_SECONDS = 15 * 60
# Argon2 hash used when the account doesn't exist, so timing is similar either way.
_DUMMY_HASH = ph.hash("pac-dummy-auth-value")


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message, self.status = message, status


@api.errorhandler(ApiError)
def _api_error(err):
    return jsonify(error=err.message), err.status


@api.errorhandler(429)
def _rate_limited(_err):
    return jsonify(error="Too many attempts. Please wait a few minutes and try again."), 429


@api.errorhandler(403)
def _forbidden(_err):
    return jsonify(error="Request blocked."), 403


# ---------------------------------------------------------------- helpers

def now() -> int:
    return int(time.time())


def body() -> dict:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ApiError("Expected a JSON body.")
    return data


def blob(data: dict, key: str, max_len: int = MAX_BLOB, required: bool = True):
    value = data.get(key)
    if value is None and not required:
        return None
    if not isinstance(value, str) or not value or len(value) > max_len or not B64_RE.match(value):
        raise ApiError(f"Invalid field: {key}")
    return value


def text(data: dict, key: str, max_len: int = 200) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > max_len:
        raise ApiError(f"Invalid field: {key}")
    return value.strip()


def norm_email(value) -> str:
    if not isinstance(value, str):
        raise ApiError("Please enter a valid email address.")
    email = value.strip().lower()
    if len(email) > 254 or not EMAIL_RE.match(email):
        raise ApiError("Please enter a valid email address.")
    return email


def iterations(data: dict) -> int:
    value = data.get("kdfIterations")
    if not isinstance(value, int) or not MIN_ITERATIONS <= value <= MAX_ITERATIONS:
        raise ApiError("Invalid key derivation settings.")
    return value


def verify_hash(stored: str, presented: str) -> bool:
    try:
        return ph.verify(stored, presented)
    except (VerificationError, InvalidHashError):
        return False


def user_by_email(email):
    return get_db().execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()


def family_membership(user_id):
    return get_db().execute(
        "SELECT fm.*, f.name AS family_name, f.owner_id FROM family_members fm "
        "JOIN families f ON f.id = fm.family_id WHERE fm.user_id = ?", (user_id,)
    ).fetchone()


def start_session(user):
    session.clear()
    session.permanent = True
    session["uid"] = user["id"]
    session["stamp"] = user["security_stamp"]


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        uid = session.get("uid")
        if not uid:
            raise ApiError("Please sign in.", 401)
        user = get_db().execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        if user is None or user["security_stamp"] != session.get("stamp"):
            session.clear()
            raise ApiError("Your session has ended. Please sign in again.", 401)
        g.user = user
        return fn(*args, **kwargs)
    return wrapper


def require_master(data: dict):
    """Re-confirm the master password (as its derived auth key) for sensitive actions."""
    if not verify_hash(g.user["auth_hash"], blob(data, "authHash", 512)):
        raise ApiError("Master password is incorrect.", 403)


def profile(user) -> dict:
    return {
        "id": user["id"],
        "email": user["email"],
        "name": user["name"],
        "kdfSalt": user["kdf_salt"],
        "kdfIterations": user["kdf_iterations"],
        "encUserKey": user["enc_user_key"],
        "publicKey": user["public_key"],
        "encPrivateKey": user["enc_private_key"],
        "twoFactorEnabled": bool(user["totp_enabled"]),
        "createdAt": user["created_at"],
    }


def fake_salt(email: str) -> str:
    """Deterministic salt for unknown emails so prelogin doesn't reveal who has an account."""
    digest = hmac.new(current_app.config["SECRET_KEY"].encode(), email.encode(), hashlib.sha256).digest()
    return base64.b64encode(digest[:16]).decode()


def record_failed_login(user):
    if user is None:
        return
    failures = user["failed_logins"] + 1
    locked_until = now() + LOCKOUT_SECONDS if failures >= LOCKOUT_THRESHOLD else 0
    db = get_db()
    db.execute("UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?",
               (0 if locked_until else failures, locked_until, user["id"]))
    db.commit()


def check_lockout(user):
    if user is not None and user["locked_until"] > now():
        minutes = max(1, (user["locked_until"] - now()) // 60)
        raise ApiError(f"Too many failed attempts. Try again in {minutes} minute(s).", 429)


def clear_failed_logins(user):
    db = get_db()
    db.execute("UPDATE users SET failed_logins = 0, locked_until = 0 WHERE id = ?", (user["id"],))
    db.commit()


# ---------------------------------------------------------------- auth

@api.post("/auth/prelogin")
@limiter.limit("30 per minute")
def prelogin():
    email = norm_email(body().get("email"))
    user = user_by_email(email)
    if user is None:
        return jsonify(kdfSalt=fake_salt(email), kdfIterations=MIN_ITERATIONS)
    return jsonify(kdfSalt=user["kdf_salt"], kdfIterations=user["kdf_iterations"])


@api.post("/auth/register")
@limiter.limit("10 per hour")
def register():
    data = body()
    email = norm_email(data.get("email"))
    name = text(data, "name", 80)
    fields = dict(
        kdf_salt=blob(data, "kdfSalt", 64),
        kdf_iterations=iterations(data),
        auth_hash=ph.hash(blob(data, "authHash", 512)),
        enc_user_key=blob(data, "encUserKey", 512),
        recovery_auth_hash=ph.hash(blob(data, "recoveryAuthHash", 512)),
        enc_user_key_recovery=blob(data, "encUserKeyRecovery", 512),
        public_key=blob(data, "publicKey", 2048),
        enc_private_key=blob(data, "encPrivateKey", 4096),
    )
    db = get_db()
    if user_by_email(email):
        raise ApiError("An account with that email already exists. Try signing in instead.", 409)
    db.execute(
        "INSERT INTO users (email, name, kdf_salt, kdf_iterations, auth_hash, enc_user_key, "
        "recovery_auth_hash, enc_user_key_recovery, public_key, enc_private_key, security_stamp, created_at) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (email, name, fields["kdf_salt"], fields["kdf_iterations"], fields["auth_hash"],
         fields["enc_user_key"], fields["recovery_auth_hash"], fields["enc_user_key_recovery"],
         fields["public_key"], fields["enc_private_key"], secrets.token_hex(16), now()),
    )
    db.commit()
    user = user_by_email(email)
    start_session(user)
    return jsonify(profile=profile(user)), 201


@api.post("/auth/login")
@limiter.limit("10 per minute; 60 per hour")
def login():
    data = body()
    email = norm_email(data.get("email"))
    auth_hash = blob(data, "authHash", 512)
    user = user_by_email(email)
    check_lockout(user)
    ok = verify_hash(user["auth_hash"] if user else _DUMMY_HASH, auth_hash) and user is not None
    if not ok:
        record_failed_login(user)
        raise ApiError("That email and master password don't match.", 401)
    if user["totp_enabled"]:
        session.clear()
        session["mfa_uid"] = user["id"]
        session["mfa_at"] = now()
        return jsonify(twoFactorRequired=True)
    clear_failed_logins(user)
    start_session(user)
    return jsonify(profile=profile(user))


@api.post("/auth/2fa")
@limiter.limit("10 per minute")
def login_2fa():
    uid, started = session.get("mfa_uid"), session.get("mfa_at", 0)
    if not uid or now() - started > 300:
        session.clear()
        raise ApiError("That sign-in took too long. Please start again.", 401)
    user = get_db().execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
    check_lockout(user)
    code = str(body().get("code", "")).replace(" ", "")
    if not user or not user["totp_enabled"] or not pyotp.TOTP(user["totp_secret"]).verify(code, valid_window=1):
        record_failed_login(user)
        raise ApiError("That code didn't work. Check your authenticator app and try again.", 401)
    clear_failed_logins(user)
    start_session(user)
    return jsonify(profile=profile(user))


@api.post("/auth/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@api.get("/auth/session")
def current_session():
    uid = session.get("uid")
    user = get_db().execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone() if uid else None
    if user is None or user["security_stamp"] != session.get("stamp"):
        return jsonify(profile=None)
    return jsonify(profile=profile(user))


@api.post("/auth/recover")
@limiter.limit("5 per minute; 20 per hour")
def recover():
    """Step 1: prove possession of the recovery key, receive the recovery-wrapped vault key."""
    data = body()
    user = user_by_email(norm_email(data.get("email")))
    check_lockout(user)
    presented = blob(data, "recoveryAuthHash", 512)
    if not verify_hash(user["recovery_auth_hash"] if user else _DUMMY_HASH, presented) or user is None:
        record_failed_login(user)
        raise ApiError("That recovery key doesn't match this account.", 401)
    return jsonify(encUserKeyRecovery=user["enc_user_key_recovery"])


@api.post("/auth/recover/reset")
@limiter.limit("5 per minute; 20 per hour")
def recover_reset():
    """Step 2: set a new master password. Two-step verification is turned off,
    because the recovery key is itself a strong second factor."""
    data = body()
    user = user_by_email(norm_email(data.get("email")))
    if user is None or not verify_hash(user["recovery_auth_hash"], blob(data, "recoveryAuthHash", 512)):
        record_failed_login(user)
        raise ApiError("That recovery key doesn't match this account.", 401)
    db = get_db()
    db.execute(
        "UPDATE users SET kdf_salt = ?, kdf_iterations = ?, auth_hash = ?, enc_user_key = ?, "
        "totp_enabled = 0, totp_secret = NULL, security_stamp = ?, failed_logins = 0, locked_until = 0 "
        "WHERE id = ?",
        (blob(data, "kdfSalt", 64), iterations(data), ph.hash(blob(data, "authHash", 512)),
         blob(data, "encUserKey", 512), secrets.token_hex(16), user["id"]),
    )
    db.commit()
    user = user_by_email(user["email"])
    start_session(user)
    return jsonify(profile=profile(user))


# ---------------------------------------------------------------- account

@api.patch("/account")
@login_required
def update_account():
    name = text(body(), "name", 80)
    db = get_db()
    db.execute("UPDATE users SET name = ? WHERE id = ?", (name, g.user["id"]))
    db.commit()
    return jsonify(ok=True)


@api.post("/account/password")
@login_required
@limiter.limit("10 per hour")
def change_password():
    data = body()
    require_master(data)
    stamp = secrets.token_hex(16)
    db = get_db()
    db.execute(
        "UPDATE users SET kdf_salt = ?, kdf_iterations = ?, auth_hash = ?, enc_user_key = ?, "
        "security_stamp = ? WHERE id = ?",
        (blob(data, "newKdfSalt", 64), iterations({"kdfIterations": data.get("newKdfIterations")}),
         ph.hash(blob(data, "newAuthHash", 512)), blob(data, "newEncUserKey", 512), stamp, g.user["id"]),
    )
    db.commit()
    session["stamp"] = stamp  # this device stays signed in; every other device is signed out
    return jsonify(ok=True)


@api.post("/account/recovery")
@login_required
def rotate_recovery():
    data = body()
    require_master(data)
    db = get_db()
    db.execute(
        "UPDATE users SET recovery_auth_hash = ?, enc_user_key_recovery = ? WHERE id = ?",
        (ph.hash(blob(data, "recoveryAuthHash", 512)), blob(data, "encUserKeyRecovery", 512), g.user["id"]),
    )
    db.commit()
    return jsonify(ok=True)


@api.post("/account/signout-everywhere")
@login_required
def signout_everywhere():
    stamp = secrets.token_hex(16)
    db = get_db()
    db.execute("UPDATE users SET security_stamp = ? WHERE id = ?", (stamp, g.user["id"]))
    db.commit()
    session["stamp"] = stamp
    return jsonify(ok=True)


@api.post("/account/delete")
@login_required
def delete_account():
    require_master(body())
    db = get_db()
    member = family_membership(g.user["id"])
    if member and member["role"] == "owner":
        raise ApiError("You own a family. Remove its members or delete the family first.", 409)
    db.execute("DELETE FROM users WHERE id = ?", (g.user["id"],))
    db.commit()
    session.clear()
    return jsonify(ok=True)


# ---------------------------------------------------------------- two-step verification

@api.post("/2fa/setup")
@login_required
def totp_setup():
    require_master(body())
    secret = pyotp.random_base32()
    uri = pyotp.TOTP(secret).provisioning_uri(name=g.user["email"], issuer_name="PAC")
    img = qrcode.make(uri, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=2)
    buf = io.BytesIO()
    img.save(buf)
    session["totp_pending"] = secret  # signed cookie; only enabled after a code is confirmed
    return jsonify(secret=secret, uri=uri,
                   qr="data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode())


@api.post("/2fa/enable")
@login_required
def totp_enable():
    secret = session.get("totp_pending")
    code = str(body().get("code", "")).replace(" ", "")
    if not secret or not pyotp.TOTP(secret).verify(code, valid_window=1):
        raise ApiError("That code didn't work. Make sure your phone's clock is correct and try again.")
    db = get_db()
    db.execute("UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE id = ?", (secret, g.user["id"]))
    db.commit()
    session.pop("totp_pending", None)
    return jsonify(ok=True)


@api.post("/2fa/disable")
@login_required
def totp_disable():
    require_master(body())
    db = get_db()
    db.execute("UPDATE users SET totp_secret = NULL, totp_enabled = 0 WHERE id = ?", (g.user["id"],))
    db.commit()
    return jsonify(ok=True)


# ---------------------------------------------------------------- items

def item_json(row) -> dict:
    return {
        "id": row["id"],
        "familyId": row["family_id"],
        "data": row["data"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "deletedAt": row["deleted_at"],
    }


def target_family(data: dict):
    """Return the family id an item should live in (None = personal), enforcing membership."""
    family_id = data.get("familyId")
    if family_id is None:
        return None
    member = family_membership(g.user["id"])
    if not member or member["family_id"] != family_id:
        raise ApiError("You're not a member of that family.", 403)
    return family_id


def owned_item(item_id: str):
    member = family_membership(g.user["id"])
    family_id = member["family_id"] if member else -1
    row = get_db().execute(
        "SELECT * FROM items WHERE id = ? AND (user_id = ? OR family_id = ?)",
        (item_id, g.user["id"], family_id),
    ).fetchone()
    if row is None:
        raise ApiError("Item not found.", 404)
    return row


def purge_trash():
    db = get_db()
    db.execute("DELETE FROM items WHERE deleted_at IS NOT NULL AND deleted_at < ?",
               (now() - TRASH_DAYS * 86400,))
    db.commit()


def insert_item(db, data: dict) -> str:
    item_id = str(uuid.uuid4())
    family_id = target_family(data)
    ts = now()
    db.execute(
        "INSERT INTO items (id, user_id, family_id, data, created_at, updated_at) VALUES (?,?,?,?,?,?)",
        (item_id, None if family_id else g.user["id"], family_id, blob(data, "data"), ts, ts),
    )
    return item_id


@api.get("/items")
@login_required
def list_items():
    purge_trash()
    member = family_membership(g.user["id"])
    rows = get_db().execute(
        "SELECT * FROM items WHERE user_id = ? OR family_id = ? ORDER BY updated_at DESC",
        (g.user["id"], member["family_id"] if member else -1),
    ).fetchall()
    return jsonify(items=[item_json(r) for r in rows])


@api.post("/items")
@login_required
def create_item():
    db = get_db()
    item_id = insert_item(db, body())
    db.commit()
    return jsonify(item=item_json(owned_item(item_id))), 201


@api.post("/items/import")
@login_required
def import_items():
    items = body().get("items")
    if not isinstance(items, list) or not 0 < len(items) <= 5000:
        raise ApiError("Nothing to import.")
    db = get_db()
    ids = [insert_item(db, item if isinstance(item, dict) else {}) for item in items]
    db.commit()
    return jsonify(imported=len(ids)), 201


@api.put("/items/<item_id>")
@login_required
def update_item(item_id):
    owned_item(item_id)
    data = body()
    family_id = target_family(data)
    db = get_db()
    db.execute(
        "UPDATE items SET data = ?, user_id = ?, family_id = ?, updated_at = ? WHERE id = ?",
        (blob(data, "data"), None if family_id else g.user["id"], family_id, now(), item_id),
    )
    db.commit()
    return jsonify(item=item_json(owned_item(item_id)))


@api.post("/items/<item_id>/trash")
@login_required
def trash_item(item_id):
    owned_item(item_id)
    db = get_db()
    db.execute("UPDATE items SET deleted_at = ? WHERE id = ?", (now(), item_id))
    db.commit()
    return jsonify(item=item_json(owned_item(item_id)))


@api.post("/items/<item_id>/restore")
@login_required
def restore_item(item_id):
    owned_item(item_id)
    db = get_db()
    db.execute("UPDATE items SET deleted_at = NULL WHERE id = ?", (item_id,))
    db.commit()
    return jsonify(item=item_json(owned_item(item_id)))


@api.delete("/items/<item_id>")
@login_required
def delete_item(item_id):
    owned_item(item_id)
    db = get_db()
    db.execute("DELETE FROM items WHERE id = ?", (item_id,))
    db.commit()
    return jsonify(ok=True)


# ---------------------------------------------------------------- family

def family_json(member) -> dict:
    db = get_db()
    rows = db.execute(
        "SELECT u.id, u.name, u.email, fm.role FROM family_members fm JOIN users u ON u.id = fm.user_id "
        "WHERE fm.family_id = ? ORDER BY fm.role DESC, u.name", (member["family_id"],)
    ).fetchall()
    return {
        "id": member["family_id"],
        "name": member["family_name"],
        "role": member["role"],
        "encFamilyKey": member["enc_family_key"],
        "members": [{"id": r["id"], "name": r["name"], "email": r["email"], "role": r["role"]} for r in rows],
    }


def require_owner():
    member = family_membership(g.user["id"])
    if not member or member["role"] != "owner":
        raise ApiError("Only the family organizer can do that.", 403)
    return member


@api.get("/family")
@login_required
def get_family():
    member = family_membership(g.user["id"])
    return jsonify(family=family_json(member) if member else None)


@api.post("/family")
@login_required
def create_family():
    data = body()
    if family_membership(g.user["id"]):
        raise ApiError("You're already part of a family.", 409)
    db = get_db()
    cur = db.execute("INSERT INTO families (name, owner_id, created_at) VALUES (?,?,?)",
                     (text(data, "name", 60), g.user["id"], now()))
    db.execute("INSERT INTO family_members (family_id, user_id, role, enc_family_key, created_at) "
               "VALUES (?,?,?,?,?)", (cur.lastrowid, g.user["id"], "owner", blob(data, "encFamilyKey", 2048), now()))
    db.commit()
    return jsonify(family=family_json(family_membership(g.user["id"]))), 201


@api.post("/family/lookup")
@login_required
@limiter.limit("30 per hour")
def lookup_member():
    require_owner()
    user = user_by_email(norm_email(body().get("email")))
    if user is None:
        raise ApiError("No PAC account uses that email yet. Ask them to create one first.", 404)
    if family_membership(user["id"]):
        raise ApiError("That person is already part of a family.", 409)
    return jsonify(user={"id": user["id"], "name": user["name"], "email": user["email"],
                         "publicKey": user["public_key"]})


@api.post("/family/members")
@login_required
def add_member():
    member = require_owner()
    data = body()
    user_id = data.get("userId")
    if not isinstance(user_id, int) or family_membership(user_id):
        raise ApiError("That person can't be added.", 409)
    db = get_db()
    if db.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone() is None:
        raise ApiError("That person can't be added.", 404)
    db.execute("INSERT INTO family_members (family_id, user_id, role, enc_family_key, created_at) "
               "VALUES (?,?,?,?,?)", (member["family_id"], user_id, "member", blob(data, "encFamilyKey", 2048), now()))
    db.commit()
    return jsonify(family=family_json(member)), 201


@api.delete("/family/members/<int:user_id>")
@login_required
def remove_member(user_id):
    me = family_membership(g.user["id"])
    if not me:
        raise ApiError("You're not part of a family.", 404)
    if user_id != g.user["id"] and me["role"] != "owner":
        raise ApiError("Only the family organizer can remove people.", 403)
    target = family_membership(user_id)
    if not target or target["family_id"] != me["family_id"]:
        raise ApiError("That person isn't in your family.", 404)
    if target["role"] == "owner":
        raise ApiError("The organizer can't leave. Delete the family instead.", 409)
    db = get_db()
    db.execute("DELETE FROM family_members WHERE user_id = ?", (user_id,))
    db.commit()
    return jsonify(ok=True)


@api.post("/family/delete")
@login_required
def delete_family():
    member = require_owner()
    require_master(body())
    db = get_db()
    db.execute("DELETE FROM families WHERE id = ?", (member["family_id"],))
    db.commit()
    return jsonify(ok=True)
