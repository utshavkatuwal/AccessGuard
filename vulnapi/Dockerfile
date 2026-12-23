# AccessGuard vulnerable fixture — LOCAL TESTING ONLY.
# Deliberately vulnerable application used as the target for integration
# tests and the Docker acceptance run. Never deploy outside this repo's
# test stack.
FROM python:3.12-slim

WORKDIR /fixture

COPY vulnapi/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY vulnapi/app.py ./

# Published on the loopback host only (see compose.yaml) so the spec can
# be imported from this machine; inside the compose network the worker
# reaches it as http://vulnapi:9000.
EXPOSE 9000

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "9000"]
