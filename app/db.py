"""SQLite storage. The server only ever stores ciphertext for vault data."""
import sqlite3
from flask import current_app, g

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id                     INTEGER PRIMARY KEY AUTOINCREMENT,
    email                  TEXT NOT NULL UNIQUE,
    name                   TEXT NOT NULL,
    kdf_salt               TEXT NOT NULL,
    kdf_iterations         INTEGER NOT NULL,
    auth_hash              TEXT NOT NULL,      -- argon2(client auth key)
    enc_user_key           TEXT NOT NULL,      -- vault key wrapped by master key
    recovery_auth_hash     TEXT NOT NULL,      -- argon2(recovery auth key)
    enc_user_key_recovery  TEXT NOT NULL,      -- vault key wrapped by recovery key
    public_key             TEXT NOT NULL,      -- RSA-OAEP public key (for family sharing)
    enc_private_key        TEXT NOT NULL,      -- RSA private key wrapped by vault key
    totp_secret            TEXT,
    totp_enabled           INTEGER NOT NULL DEFAULT 0,
    security_stamp         TEXT NOT NULL,
    failed_logins          INTEGER NOT NULL DEFAULT 0,
    locked_until           INTEGER NOT NULL DEFAULT 0,
    created_at             INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS families (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS family_members (
    family_id      INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
    user_id        INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    role           TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    enc_family_key TEXT NOT NULL,             -- family key wrapped with member's RSA public key
    created_at     INTEGER NOT NULL,
    PRIMARY KEY (family_id, user_id)
);

CREATE TABLE IF NOT EXISTS items (
    id          TEXT PRIMARY KEY,
    user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
    family_id   INTEGER REFERENCES families(id) ON DELETE CASCADE,
    data        TEXT NOT NULL,                -- AES-GCM ciphertext
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    CHECK ((user_id IS NULL) <> (family_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_items_user ON items(user_id);
CREATE INDEX IF NOT EXISTS idx_items_family ON items(family_id);
"""


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(current_app.config["DATABASE"])
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


def close_db(_exc=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db(app):
    with app.app_context():
        db = sqlite3.connect(app.config["DATABASE"])
        db.execute("PRAGMA journal_mode = WAL")
        db.executescript(SCHEMA)
        db.commit()
        db.close()
    app.teardown_appcontext(close_db)
