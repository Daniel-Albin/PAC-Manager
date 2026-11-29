import pyotp


def reg_payload(email="mom@example.com", auth="auth-key-1", name="Mom"):
    return {
        "email": email, "name": name, "kdfSalt": "c2FsdHNhbHRzYWx0c2FsdA==", "kdfIterations": 600000,
        "authHash": auth, "encUserKey": "v1.aXY.Y3Q", "recoveryAuthHash": "recovery-auth",
        "encUserKeyRecovery": "v1.aXY.cmVj", "publicKey": "cHVibGlj", "encPrivateKey": "v1.aXY.cHJpdg",
    }


def register(c, **kw):
    r = c.post("/api/auth/register", reg_payload(**kw))
    assert r.status_code == 201, r.json
    return r.json["profile"]


def test_pages_have_strict_security_headers(client):
    r = client.get("/")
    assert r.status_code == 200
    assert "script-src 'self'" in r.headers["Content-Security-Policy"]
    assert r.headers["X-Frame-Options"] == "DENY"
    assert client.get("/app").status_code == 200


def test_csrf_header_required(app):
    raw = app.test_client()
    assert raw.post("/api/auth/prelogin", json={"email": "a@b.co"}).status_code == 403


def test_register_login_and_session(client, make_client):
    p = register(client)
    assert p["email"] == "mom@example.com" and p["encUserKey"] == "v1.aXY.Y3Q"
    assert "auth_hash" not in p and "authHash" not in p
    assert client.get("/api/auth/session").json["profile"]["id"] == p["id"]

    other = make_client()
    assert other.post("/api/auth/login", {"email": "mom@example.com", "authHash": "wrong"}).status_code == 401
    r = other.post("/api/auth/login", {"email": "MOM@example.com ", "authHash": "auth-key-1"})
    assert r.status_code == 200 and r.json["profile"]["id"] == p["id"]


def test_duplicate_registration_rejected(client):
    register(client)
    assert client.post("/api/auth/register", reg_payload()).status_code == 409


def test_weak_kdf_rejected(client):
    payload = reg_payload()
    payload["kdfIterations"] = 1000
    assert client.post("/api/auth/register", payload).status_code == 400


def test_prelogin_does_not_reveal_accounts(client):
    register(client)
    known = client.post("/api/auth/prelogin", {"email": "mom@example.com"}).json
    unknown = client.post("/api/auth/prelogin", {"email": "nobody@example.com"}).json
    again = client.post("/api/auth/prelogin", {"email": "nobody@example.com"}).json
    assert set(known) == set(unknown) == {"kdfSalt", "kdfIterations"}
    assert unknown == again


def test_lockout_after_repeated_failures(client, make_client):
    register(client)
    c = make_client()
    for _ in range(10):
        c.post("/api/auth/login", {"email": "mom@example.com", "authHash": "nope"})
    r = c.post("/api/auth/login", {"email": "mom@example.com", "authHash": "auth-key-1"})
    assert r.status_code == 429


def test_items_require_login(client):
    assert client.get("/api/items").status_code == 401


def test_item_crud_and_trash(client):
    register(client)
    item = client.post("/api/items", {"data": "v1.aXY.aXRlbQ"}).json["item"]
    assert client.get("/api/items").json["items"][0]["id"] == item["id"]

    r = client.put(f"/api/items/{item['id']}", {"data": "v1.aXY.bmV3"})
    assert r.json["item"]["data"] == "v1.aXY.bmV3"

    assert client.post(f"/api/items/{item['id']}/trash").json["item"]["deletedAt"]
    assert client.post(f"/api/items/{item['id']}/restore").json["item"]["deletedAt"] is None
    assert client.delete(f"/api/items/{item['id']}").status_code == 200
    assert client.get("/api/items").json["items"] == []


def test_users_cannot_touch_each_others_items(client, make_client):
    register(client)
    item = client.post("/api/items", {"data": "v1.aXY.aXRlbQ"}).json["item"]
    eve = make_client()
    register(eve, email="eve@example.com")
    assert eve.get("/api/items").json["items"] == []
    assert eve.put(f"/api/items/{item['id']}", {"data": "v1.aXY.aGFjaw"}).status_code == 404
    assert eve.delete(f"/api/items/{item['id']}").status_code == 404
    assert eve.post(f"/api/items/{item['id']}/trash").status_code == 404


def test_two_factor_flow(client, make_client):
    register(client)
    setup = client.post("/api/2fa/setup", {"authHash": "auth-key-1"}).json
    assert setup["qr"].startswith("data:image/svg+xml")
    assert client.post("/api/2fa/enable", {"code": "000000"}).status_code == 400
    assert client.post("/api/2fa/enable", {"code": pyotp.TOTP(setup["secret"]).now()}).status_code == 200

    c = make_client()
    r = c.post("/api/auth/login", {"email": "mom@example.com", "authHash": "auth-key-1"})
    assert r.json == {"twoFactorRequired": True}
    # Password alone must not grant vault access.
    assert c.get("/api/items").status_code == 401
    assert c.post("/api/auth/2fa", {"code": "123456"}).status_code == 401
    r = c.post("/api/auth/2fa", {"code": pyotp.TOTP(setup["secret"]).now()})
    assert r.status_code == 200 and r.json["profile"]["twoFactorEnabled"]
    assert c.get("/api/items").status_code == 200


def test_password_change_signs_out_other_devices(client, make_client):
    register(client)
    laptop = make_client()
    laptop.post("/api/auth/login", {"email": "mom@example.com", "authHash": "auth-key-1"})
    r = client.post("/api/account/password", {
        "authHash": "auth-key-1", "newKdfSalt": "bmV3c2FsdA==", "newKdfIterations": 600000,
        "newAuthHash": "auth-key-2", "newEncUserKey": "v1.aXY.bmV3a2V5"})
    assert r.status_code == 200
    assert client.get("/api/auth/session").json["profile"]
    assert laptop.get("/api/auth/session").json["profile"] is None
    fresh = make_client()
    assert fresh.post("/api/auth/login", {"email": "mom@example.com", "authHash": "auth-key-2"}).status_code == 200


def test_recovery_resets_password_and_2fa(client, make_client):
    register(client)
    setup = client.post("/api/2fa/setup", {"authHash": "auth-key-1"}).json
    client.post("/api/2fa/enable", {"code": pyotp.TOTP(setup["secret"]).now()})

    c = make_client()
    assert c.post("/api/auth/recover", {"email": "mom@example.com", "recoveryAuthHash": "bad"}).status_code == 401
    r = c.post("/api/auth/recover", {"email": "mom@example.com", "recoveryAuthHash": "recovery-auth"})
    assert r.json["encUserKeyRecovery"] == "v1.aXY.cmVj"
    r = c.post("/api/auth/recover/reset", {
        "email": "mom@example.com", "recoveryAuthHash": "recovery-auth", "kdfSalt": "bmV3",
        "kdfIterations": 600000, "authHash": "auth-key-9", "encUserKey": "v1.aXY.cmVzZXQ"})
    assert r.status_code == 200 and not r.json["profile"]["twoFactorEnabled"]
    assert client.get("/api/auth/session").json["profile"] is None  # old sessions revoked


def test_family_sharing(client, make_client):
    register(client, name="Dan", email="dan@example.com")
    mom = make_client()
    mom_profile = register(mom, email="mom@example.com")
    eve = make_client()
    register(eve, email="eve@example.com")

    fam = client.post("/api/family", {"name": "Albin Family", "encFamilyKey": "d3JhcHBlZA"}).json["family"]
    assert fam["role"] == "owner"
    found = client.post("/api/family/lookup", {"email": "mom@example.com"}).json["user"]
    assert found["publicKey"] == "cHVibGlj"
    assert mom.post("/api/family/lookup", {"email": "eve@example.com"}).status_code == 403
    client.post("/api/family/members", {"userId": mom_profile["id"], "encFamilyKey": "Zm9ybW9t"})

    shared = client.post("/api/items", {"data": "v1.aXY.c2hhcmVk", "familyId": fam["id"]}).json["item"]
    mom_items = mom.get("/api/items").json["items"]
    assert [i["id"] for i in mom_items] == [shared["id"]]
    assert mom.get("/api/family").json["family"]["encFamilyKey"] == "Zm9ybW9t"
    assert eve.post("/api/items", {"data": "v1.aXY.eA", "familyId": fam["id"]}).status_code == 403
    assert eve.put(f"/api/items/{shared['id']}", {"data": "v1.aXY.eA"}).status_code == 404

    # Members can leave; afterwards the shared items disappear for them.
    assert mom.delete(f"/api/family/members/{mom_profile['id']}").status_code == 200
    assert mom.get("/api/items").json["items"] == []
