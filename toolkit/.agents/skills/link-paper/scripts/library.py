"""Read a consistent snapshot from Zotero Desktop's personal library."""

import hashlib
import json
import re
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import url2pathname

KEY = re.compile(r"[A-Z0-9]{8}")


ITEMS = "/api/users/0/items/"


def request(method, path, body=None, headers=None):
    # Desktop attachment locations must never be fetched through a proxy or redirect.
    connection = HTTPConnection("127.0.0.1", 23119, timeout=90 if path == "/api/local/authorize" else 15)
    try:
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        if response.status not in (200, 204):
            raise ValueError(f"Zotero Desktop HTTP {response.status}")
        return response.read(), response.headers
    except HTTPException as exc:
        raise ValueError("Invalid Zotero Desktop response") from exc
    finally:
        connection.close()


def read(suffix):
    return request("GET", ITEMS + suffix)


class LocalWriter:
    def __init__(self):
        _, headers = request("GET", "/api/")
        server = headers.get("Zotero-Server-ID")
        if not server:
            raise ValueError("Local writes require Zotero 10 or later")
        self.headers = {"Zotero-Server-ID": server, "Content-Type": "application/json"}
        self.key = None

    def item(self, key):
        if not KEY.fullmatch(key):
            raise ValueError("Invalid item key")
        data, _ = request("GET", ITEMS + key, headers=self.headers)
        return json.loads(data)

    def update_item(self, item):
        key = item["key"]
        if not KEY.fullmatch(key):
            raise ValueError("Invalid item key")
        if not self.key:
            data, _ = request("POST", "/api/local/authorize",
                              json.dumps({"appName": "Link Paper"}), self.headers)
            permission = json.loads(data)
            token = permission["key"]
            if permission.get("remember") is True:
                self.key = token
        else:
            token = self.key
        headers = {**self.headers, "Zotero-API-Key": token,
                   "If-Unmodified-Since-Version": str(item["version"])}
        request("PATCH", ITEMS + key, json.dumps({"relations": item["relations"]}), headers)


def page(start, limit=100):
    data, headers = read(f"top?start={start}&limit={limit}")
    return json.loads(data), headers


def attachment(key):
    if not KEY.fullmatch(key):
        raise ValueError("Invalid attachment key")
    child = json.loads(read(key)[0])
    if child.get("key") != key:
        raise ValueError("Attachment identity changed")
    return child


def pdf_path(key):
    if not KEY.fullmatch(key):
        raise ValueError("Invalid attachment key")
    parts = urlsplit(read(key + "/file/view/url")[0].decode().strip())
    path = Path(url2pathname(parts.path))
    if parts.scheme != "file" or parts.netloc not in {"", "localhost"} or not path.is_absolute():
        raise ValueError("Expected a local file URI")
    if not path.is_file():
        raise ValueError("Attachment not available locally")
    return path


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def inventory():
    items, keys = [], set()
    total, version = None, None
    while total is None or len(items) < total:
        batch, headers = page(len(items))
        current = (int(headers["Total-Results"]), headers["Last-Modified-Version"])
        if current[1] is None:
            raise ValueError("Zotero 未返回库版本")
        if total is None:
            total, version = current
        if current != (total, version):
            raise ValueError("Zotero 库在分页期间变化，请重新读取")
        if not isinstance(batch, list) or (not batch and len(items) < total):
            raise ValueError("Zotero 分页结果不完整")
        for item in batch:
            if item["key"] in keys:
                raise ValueError("Zotero 分页出现重复条目")
            keys.add(item["key"])
        items.extend(batch)
        if len(items) > total:
            raise ValueError("Zotero 返回数量超过总数")
    _, headers = page(0, 1)
    if (int(headers["Total-Results"]), headers["Last-Modified-Version"]) != (total, version):
        raise ValueError("Zotero 库在扫描结束时变化，请重新读取")
    return [i for i in items if i["data"]["itemType"] not in {"attachment", "note"}]
