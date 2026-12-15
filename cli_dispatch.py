"""Stateless stdin/stdout CLI dispatcher for self-hosted web gateways (PHP/CGI/reverse-proxy)."""

from __future__ import annotations

import json
import sys
from typing import Any

from server import dispatch_api_request


def dispatch_request(
    method: str,
    path: str,
    query: dict[str, Any] | None = None,
    body: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Normalize query params and invoke the shared L.O.C.O. API dispatcher."""
    norm_qs: dict[str, list[str]] = {}
    for k, v in (query or {}).items():
        if isinstance(v, list):
            norm_qs[str(k)] = [str(item) for item in v]
        elif v is not None:
            norm_qs[str(k)] = [str(v)]
    return dispatch_api_request(method, path, norm_qs, body or {})


def main() -> int:
    raw = sys.stdin.read()
    if not raw.strip():
        out = {
            "status": 400,
            "content_type": "application/json; charset=utf-8",
            "filename": None,
            "body_text": json.dumps({"error": "Empty dispatcher request"}),
        }
        sys.stdout.write(json.dumps(out))
        return 0
    try:
        req = json.loads(raw)
        out = dispatch_request(
            method=str(req.get("method") or "GET"),
            path=str(req.get("path") or "/"),
            query=req.get("query") or {},
            body=req.get("body") or {},
        )
    except Exception as exc:
        out = {
            "status": 500,
            "content_type": "application/json; charset=utf-8",
            "filename": None,
            "body_text": json.dumps({"error": str(exc)}),
        }
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
