# PAC — Every password. One safe place.

PAC is a private, **zero-knowledge** password manager built for families. It's simple enough for anyone to use, and secure enough that the server hosting it can't read a single password.

- **Logins, payment cards, Wi‑Fi networks, notes and identities**, with search, favorites and Recently Deleted (30-day recycle bin)
- **Family Vault**: share the Wi‑Fi, streaming and utility logins while everything else stays private
- **Password Health**: flags weak, reused, old and *leaked* passwords (via k-anonymity, so your passwords never leave the device)
- **Generator**: random or memorable passphrases
- **Built-in authenticator codes** (TOTP) for your own accounts
- **Two-step verification** to sign in to PAC itself
- **Printable Recovery Kit** so a forgotten master password doesn't mean a lost vault
- **Import** from Chrome, Safari, Firefox, 1Password, Bitwarden and LastPass (CSV), and **export** to CSV
- **Text Size** (Normal, Large, Largest; adjustable before sign-in too), light/dark themes, auto-lock and keyboard shortcuts (`/` search, `N` new, `⌘L` lock)
- Works on phones, tablets and computers, and can be installed to the home screen
- **No frontend dependencies and no build step.** Fewer moving parts means less to attack.

## Security model

All vault encryption happens **in the browser** using the Web Crypto API.

```
master password ──PBKDF2-SHA256, 600,000 rounds──▶ master key           (never leaves the device)
master key ──HKDF "auth"──▶ auth key ──▶ server stores Argon2id(auth key)
master key ──HKDF "wrap"──▶ wrap key ──AES-256-GCM──▶ encrypted vault key
vault key (random 256-bit) ──AES-256-GCM──▶ every item
recovery key (random ~158-bit) ──HKDF──▶ second encrypted copy of the vault key
RSA-OAEP-2048 keypair ──▶ shares the family key between members
```

The server stores only ciphertext, encrypted keys, public keys and an Argon2 hash. A full database leak gives an attacker scrambled data, and each master-password guess costs 600k PBKDF2 rounds.

Server hardening includes:
- Strict Content-Security-Policy (no inline scripts)
- CSRF protection through a required custom header plus `SameSite=Strict` cookies
- HSTS
- Per-IP rate limits and per-account lockout
- Ownership checks on every item
- Sessions revoked on password change via a security stamp
- 2FA enforced before any vault access
- No account enumeration on the prelogin step

**Known limitations** (honest list for a self-hosted family app):
- Removing a family member doesn't rotate the family key. Change any shared passwords they knew. The UI reminds you.
- Like any web-based manager, you trust the server to deliver unmodified JavaScript. Host it yourself, over HTTPS.
- The rate limiter's memory store is per-process. For multiple workers, set `PAC_RATELIMIT_STORAGE` to a Redis URL.

## Run it locally

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python run.py            # http://127.0.0.1:5050
.venv/bin/pip install pytest && .venv/bin/pytest   # API test suite
```

## Host it for your family

PAC **must** be served over HTTPS in production: browsers only expose Web Crypto on secure origins, and session cookies are `Secure`.

```bash
docker build -t pac .
docker run -d -p 8000:8000 -v pac-data:/app/instance --name pac pac
```

Put it behind a TLS-terminating reverse proxy such as Caddy (`pac.yourdomain.com { reverse_proxy localhost:8000 }`), Cloudflare Tunnel or Tailscale. Back up the `instance/` volume. It holds `pac.db` and the server's `secret_key`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PAC_SECRET_KEY` | generated into `instance/secret_key` | Signs session cookies |
| `PAC_DATABASE` | `instance/pac.db` | SQLite database path |
| `PAC_RATELIMIT_STORAGE` | `memory://` | e.g. `redis://localhost:6379` |
| `PAC_INSECURE_COOKIES` | unset | Set to `1` only for local http development |

## Project layout

```
app/            Flask API (auth, items, family, 2FA). Stores ciphertext only.
static/js/      crypto.js (all cryptography), vault.js (key/state management), views/
static/css/     base.css (design system), app.css, landing.css
tests/          API tests: auth, 2FA bypass, ownership, lockout, recovery, family isolation
```

## History

PAC started as a university team project (Flask + PostgreSQL). This version is a ground-up security and design overhaul. The original encrypted items with a key derived from the *stored* password hash, so the server could decrypt everything. It also let users skip 2FA and kept credentials in source. Those issues are fixed by the zero-knowledge design above.
