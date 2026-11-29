FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY static ./static
COPY wsgi.py .
RUN useradd -r pac && mkdir -p instance && chown pac instance
USER pac
VOLUME ["/app/instance"]
EXPOSE 8000
CMD ["gunicorn", "-w", "1", "--threads", "8", "-b", "0.0.0.0:8000", "wsgi:app"]
