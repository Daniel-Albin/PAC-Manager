"""Development server. For production, see README (gunicorn behind HTTPS)."""
import os

os.environ.setdefault("PAC_INSECURE_COOKIES", "1")  # allow http://localhost during development

from app import create_app  # noqa: E402

app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 5050)), debug=False)
