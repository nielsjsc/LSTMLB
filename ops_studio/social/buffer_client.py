"""
Buffer GraphQL API + Direct TUS Media Upload Client
===================================================
Uses Buffer's current GraphQL API (`https://api.buffer.com`) and direct single-request
tus media upload service (`https://uploads.buffer.com/uploads`), authenticated via
`Authorization: Bearer ${BUFFER_API_KEY}`.
"""

from __future__ import annotations

import base64
import json
import os
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

BUFFER_GRAPHQL_URL = "https://api.buffer.com"
BUFFER_UPLOADS_URL = "https://uploads.buffer.com/uploads"
FREE_QUEUE_LIMIT = 10

_PROJECT_ROOT = Path(__file__).resolve().parents[2]


class BufferAPIError(RuntimeError):
    """Raised when Buffer GraphQL or TUS upload returns an error."""

    def __init__(self, message: str, status_code: Optional[int] = None):
        super().__init__(message)
        self.status_code = status_code


def _load_buffer_api_key() -> Optional[str]:
    """Read BUFFER_API_KEY from environment or project `.env` file."""
    key = (os.getenv("BUFFER_API_KEY") or "").strip()
    if key:
        return key
    for env_path in (_PROJECT_ROOT / ".env", _PROJECT_ROOT / "web-app" / "backend" / ".env"):
        if env_path.exists():
            try:
                for raw in env_path.read_text(encoding="utf-8").splitlines():
                    line = raw.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    if k.strip() == "BUFFER_API_KEY":
                        cleaned = v.strip().strip('"').strip("'")
                        if cleaned:
                            return cleaned
            except Exception:
                pass
    return None


def _default_http_request(
    url: str,
    method: str,
    headers: Dict[str, str],
    body: bytes,
    timeout: int = 30,
) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return int(resp.status), resp.read()
    except urllib.error.HTTPError as exc:
        err_body = exc.read() if exc.fp else b""
        return int(exc.code), err_body
    except urllib.error.URLError as exc:
        raise BufferAPIError(f"Network error contacting Buffer ({url}): {exc.reason}") from exc


def _to_pacific_date(iso_ts: Optional[str]) -> Optional[str]:
    if not iso_ts:
        return None
    try:
        from zoneinfo import ZoneInfo

        cleaned = iso_ts.replace("Z", "+00:00")
        dt = datetime.fromisoformat(cleaned)
        return dt.astimezone(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    except Exception:
        return iso_ts[:10] if len(iso_ts) >= 10 else None


class BufferClient:
    """Thin, testable client for Buffer GraphQL + TUS image uploads."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        http_fn: Optional[Callable[[str, str, Dict[str, str], bytes, int], tuple[int, bytes]]] = None,
    ):
        self.api_key = api_key if api_key is not None else _load_buffer_api_key()
        self._http = http_fn or _default_http_request

    @property
    def is_configured(self) -> bool:
        return bool(self.api_key)

    def graphql(self, query: str, variables: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        if not self.api_key:
            raise BufferAPIError("BUFFER_API_KEY is not configured in .env or environment.", status_code=401)

        payload = json.dumps({"query": query, "variables": variables or {}}).encode("utf-8")
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        status, raw = self._http(BUFFER_GRAPHQL_URL, "POST", headers, payload, 30)
        if status >= 400:
            msg = raw.decode("utf-8", errors="replace")[:400]
            raise BufferAPIError(f"Buffer GraphQL HTTP {status}: {msg}", status_code=status)

        parsed = json.loads(raw.decode("utf-8"))
        if parsed.get("errors"):
            errs = "; ".join(str(e.get("message", e)) for e in parsed["errors"])
            raise BufferAPIError(f"Buffer GraphQL error: {errs}")
        return parsed.get("data") or {}

    def get_organization_and_channels(self) -> Dict[str, Any]:
        """Discover organizationId and connected X (twitter) / Bluesky channels."""
        acct_data = self.graphql("query { account { organizations { id name } } }")
        orgs = (acct_data.get("account") or {}).get("organizations") or []
        if not orgs:
            raise BufferAPIError("No Buffer organizations found for this API key.")
        org = orgs[0]
        org_id = org["id"]

        ch_query = """
        query GetChannels($orgId: OrganizationId!) {
          channels(input: { organizationId: $orgId }) {
            id
            name
            displayName
            service
            isQueuePaused
          }
        }
        """
        ch_data = self.graphql(ch_query, {"orgId": org_id})
        channels = ch_data.get("channels") or []
        x_ch = next((c for c in channels if (c.get("service") or "").lower() in ("twitter", "x")), None)
        bsky_ch = next((c for c in channels if (c.get("service") or "").lower() == "bluesky"), None)
        threads_ch = next((c for c in channels if (c.get("service") or "").lower() == "threads"), None)
        return {
            "organization_id": org_id,
            "organization_name": org.get("name"),
            "channels": channels,
            "x_channel": x_ch,
            "bluesky_channel": bsky_ch,
            "threads_channel": threads_ch,
        }

    def get_queue_status(self) -> Dict[str, Any]:
        """Return live Buffer connection status, per-channel N/10 meters, and scheduled dates."""
        if not self.is_configured:
            return {
                "connected": False,
                "reason": "Missing BUFFER_API_KEY in .env",
                "organization_id": None,
                "channels": {"x": None, "bluesky": None, "threads": None},
                "scheduled_by_date": {},
                "free_limit": FREE_QUEUE_LIMIT,
            }

        info = self.get_organization_and_channels()
        org_id = info["organization_id"]
        x_ch = info["x_channel"]
        bsky_ch = info["bluesky_channel"]
        threads_ch = info["threads_channel"]
        channel_ids = [c["id"] for c in (x_ch, bsky_ch, threads_ch) if c]

        posts: List[Dict[str, Any]] = []
        if channel_ids:
            posts_query = """
            query GetQueue($orgId: OrganizationId!, $channelIds: [ChannelId!]) {
              posts(first: 30, input: { organizationId: $orgId, filter: { status: [scheduled, sent], channelIds: $channelIds } }) {
                edges {
                  node {
                    id
                    text
                    dueAt
                    channelId
                    status
                  }
                }
              }
            }
            """
            p_data = self.graphql(posts_query, {"orgId": org_id, "channelIds": channel_ids})
            edges = (p_data.get("posts") or {}).get("edges") or []
            posts = [e["node"] for e in edges if e and e.get("node")]

        x_id = x_ch["id"] if x_ch else None
        bsky_id = bsky_ch["id"] if bsky_ch else None
        threads_id = threads_ch["id"] if threads_ch else None
        queued_counts = {"x": 0, "bluesky": 0, "threads": 0}
        scheduled_by_date: Dict[str, Dict[str, Any]] = {}

        for node in posts:
            cid = node.get("channelId")
            st = (node.get("status") or "").lower()
            due_date = _to_pacific_date(node.get("dueAt"))
            svc = (
                "x" if cid == x_id
                else ("bluesky" if cid == bsky_id else ("threads" if cid == threads_id else None))
            )
            if svc and st == "scheduled":
                queued_counts[svc] += 1
            if due_date and svc:
                entry = scheduled_by_date.setdefault(due_date, {"x": None, "bluesky": None, "threads": None})
                entry[svc] = {
                    "id": node.get("id"),
                    "status": st,
                    "due_at": node.get("dueAt"),
                }

        def _fmt_ch(ch: Optional[Dict[str, Any]], svc_key: str) -> Optional[Dict[str, Any]]:
            if not ch:
                return None
            q = queued_counts[svc_key]
            return {
                "id": ch["id"],
                "name": ch.get("displayName") or ch.get("name"),
                "service": ch.get("service"),
                "is_paused": bool(ch.get("isQueuePaused")),
                "queued": q,
                "limit": FREE_QUEUE_LIMIT,
                "remaining": max(0, FREE_QUEUE_LIMIT - q),
            }

        return {
            "connected": True,
            "reason": None,
            "organization_id": org_id,
            "organization_name": info["organization_name"],
            "free_limit": FREE_QUEUE_LIMIT,
            "channels": {
                "x": _fmt_ch(x_ch, "x"),
                "bluesky": _fmt_ch(bsky_ch, "bluesky"),
                "threads": _fmt_ch(threads_ch, "threads"),
            },
            "scheduled_by_date": scheduled_by_date,
        }

    def upload_image(self, png_bytes: bytes, filename: str, organization_id: str) -> str:
        """Upload a PNG directly via single-request tus POST and return asset.id."""
        if not self.api_key:
            raise BufferAPIError("BUFFER_API_KEY is not configured.", status_code=401)

        fn_b64 = base64.b64encode(filename.encode("utf-8")).decode("ascii")
        org_b64 = base64.b64encode(organization_id.encode("utf-8")).decode("ascii")
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Tus-Resumable": "1.0.0",
            "Content-Type": "application/offset+octet-stream",
            "Upload-Length": str(len(png_bytes)),
            "Upload-Metadata": f"filename {fn_b64},organizationId {org_b64}",
        }
        status, raw = self._http(BUFFER_UPLOADS_URL, "POST", headers, png_bytes, 45)
        if status == 403:
            raise BufferAPIError(
                "Buffer media upload returned 403 Forbidden — check that your BUFFER_API_KEY "
                "has `assets:write` and `assets:read` scopes enabled.",
                status_code=403,
            )
        if status >= 400:
            msg = raw.decode("utf-8", errors="replace")[:400]
            raise BufferAPIError(f"Buffer TUS upload HTTP {status}: {msg}", status_code=status)

        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise BufferAPIError(f"Buffer upload returned non-JSON payload: {raw[:200]!r}") from exc

        asset_id = parsed.get("id") or (parsed.get("asset") or {}).get("id")
        if not asset_id:
            raise BufferAPIError(f"Buffer upload succeeded but missing asset id: {parsed}")
        return str(asset_id)

    def create_post(
        self,
        *,
        text: str,
        channel_id: str,
        due_at_utc: str,
        asset_id: Optional[str] = None,
        save_to_draft: bool = False,
    ) -> Dict[str, Any]:
        """Schedule (or draft) a single post on a Buffer channel via GraphQL `createPost`."""
        mutation = """
        mutation CreatePost($input: CreatePostInput!) {
          createPost(input: $input) {
            ... on PostActionSuccess {
              post {
                id
                status
                dueAt
              }
            }
            ... on MutationError {
              message
            }
          }
        }
        """
        post_input: Dict[str, Any] = {
            "text": text,
            "channelId": channel_id,
            "schedulingType": "automatic",
            "mode": "customScheduled",
            "dueAt": due_at_utc,
            "saveToDraft": bool(save_to_draft),
        }
        if asset_id:
            post_input["assets"] = [{"image": {"id": asset_id}}]

        data = self.graphql(mutation, {"input": post_input})
        res = data.get("createPost") or {}
        if res.get("message") and not res.get("post"):
            raise BufferAPIError(f"Buffer createPost error: {res['message']}")
        post = res.get("post") or res
        return {
            "id": post.get("id"),
            "status": post.get("status") or ("draft" if save_to_draft else "scheduled"),
            "due_at": post.get("dueAt") or due_at_utc,
        }
