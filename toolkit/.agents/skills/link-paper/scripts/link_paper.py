"""Find both directions of direct citations in the local Zotero personal library."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import library
from bibliography import extract

DOI = re.compile(r"\b10\.\d{4,9}/[-._;()/:a-z0-9]+", re.IGNORECASE)
YEAR = re.compile(r"\b(?:19|20)\d{2}(?=[a-z]?\b)")
PARSER = hashlib.sha256(Path(__file__).with_name("bibliography.py").read_bytes()).hexdigest()[:12]


def normalized(text):
    text = unicodedata.normalize("NFKD", text.casefold())
    return "".join(ch for ch in text if ch.isalnum())


def dois(text):
    result = set()
    for value in DOI.findall(text.casefold()):
        value = value.rstrip(".;")
        while value.endswith(")") and value.count(")") > value.count("("):
            value = value[:-1]
        result.add(value)
    return result


def identity(item):
    data = item["data"]
    return (
        item["library"]["id"],
        data["itemType"],
        data.get("title"),
        data.get("DOI"),
        data.get("creators"),
        data.get("date"),
        item.get("links", {}).get("attachment", {}).get("href"),
    )


def title_prefix(ref, title):
    # A title inside a longer title (e.g. a comment on a paper) is not a citation.
    quoted = re.search(r'[“"《](.+?)[”"》]', ref)
    if quoted:
        return ref[: quoted.start()] if normalized(quoted[1]) == title else ""
    prefix, _, suffix = normalized(ref).partition(title)
    start = end = None
    for sep in re.finditer(r"""[“”‘’",.:;，。、《》\[]""", ref):
        if normalized(ref[: sep.start()]) == prefix:
            start = sep.end()
        if start and normalized(ref[sep.end() :]) == suffix:
            end = sep.start()
            break
    return ref[:start] if end else ""


def select(items, args):
    if args.all:
        return set(items)
    if args.collection:
        keys = {k for k, item in items.items() if args.collection in item["data"].get("collections", [])}
        if not keys:
            raise ValueError("该 Zotero 分类不存在或没有直属文献")
        return keys
    keys = set(args.items)
    if not keys.issubset(items):
        raise ValueError("请指定个人文库中的 Zotero 父条目键")
    return keys


def load_titles(path):
    titles = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(titles, dict) or any(
        not library.KEY.fullmatch(key) or not isinstance(title, str) or not title.strip()
        for key, title in titles.items()
    ):
        raise ValueError("题名映射应为以 Zotero 条目键为键、标准题名为值的 JSON 对象")
    return titles


class Index:
    def __init__(self, items, titles=None):
        titles = titles or {}
        self.by_doi = defaultdict(set)
        self.by_title = defaultdict(set)
        self.details = {}
        for key, item in items.items():
            data = item["data"]
            title = normalized(titles.get(key, data.get("title", "")))
            identifiers = dois(data.get("DOI", ""))
            for doi in identifiers:
                self.by_doi[doi].add(key)
            if len(title) >= 12:
                self.by_title[title].add(key)
            author = next((c for c in data.get("creators", []) if c["creatorType"] == "author"), {})
            name = author.get("name", "").split(",")[0].strip()
            surname = author.get("lastName") or name.rsplit(" ", 1)[-1]
            # PDF text layers can concatenate every part of a creator's name.
            given = author.get("firstName") or name.rpartition(" ")[0]
            joined = normalized(given + surname) if given and surname else None
            self.details[key] = (
                title,
                identifiers,
                normalized(surname),
                joined,
                YEAR.search(data.get("date", "")),
            )

    def match(self, ref):
        ids = dois(ref)
        text = normalized(ref)
        by_id = {key for doi in ids for key in self.by_doi.get(doi, ())}
        by_name = {key for title, keys in self.by_title.items() if title in text for key in keys}
        candidates = by_id | by_name
        if not candidates:
            return None
        if len(candidates) != 1 or len(ids) > 1:
            return sorted(candidates), "ambiguous"
        key = next(iter(candidates))
        title, known_ids, surname, joined, year = self.details[key]
        if by_id:
            return [key], "doi"
        if ids and known_ids:
            return [key], "doi-conflict"
        prefix = title_prefix(ref, title)
        prefix = re.sub(r"^(?:\[[^\]]+\]|\d+\.)\s*", "", prefix)
        names = [normalized(w) for w in re.findall(r"[^\W\d_]+(?:[-’'][^\W\d_]+)*", prefix)]
        if (
            len(title) < 20
            or not names
            or (surname not in names and joined != names[0])
            or not year
            or year[0] not in YEAR.findall(DOI.sub("", ref))
        ):
            return [key], "check-metadata"
        return [key], "title-author-year"


def store(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False, encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(f.name, path)


def references(item, root, *, fresh=False):
    link = item["links"].get("attachment", {})
    if link.get("attachmentType") != "application/pdf":
        return None, [], "no-pdf"
    key = link["href"].rsplit("/", 1)[-1]
    try:
        child = library.attachment(key)
        if (
            child["data"].get("parentItem") != item["key"]
            or child["data"].get("deleted")
            or child["data"].get("contentType") != "application/pdf"
            or child["library"]["id"] != item["library"]["id"]
        ):
            return None, [], "attachment-mismatch"
        path = library.pdf_path(key)
        digest = library.digest(path)
        cache = root / "cache" / (PARSER + "-" + digest + ".json")
        if not fresh and cache.exists():
            refs = json.loads(cache.read_text(encoding="utf-8"))
        else:
            refs = extract(path)
            if refs:
                store(cache, refs)
        return {"attachment": key, "sha256": digest}, refs, None if refs else "no-references"
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        return None, [], f"{key}: {exc}"


def scan(items, scope, root, titles=None):
    index = Index(items, titles)
    matches, review, skipped = {}, [], {}
    count = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = pool.map(lambda item: references(item, root), items.values())
        for source, (pdf, refs, error) in zip(items, results):
            if error:
                skipped[source] = error
            count += len(refs)
            for ref in refs:
                result = index.match(ref)
                if not result:
                    continue
                keys, method = result
                if source not in scope and scope.isdisjoint(keys):
                    continue
                if keys == [source]:
                    continue
                evidence = dict(citing=source, reference=ref, method=method, **pdf)
                if method in ("doi", "title-author-year"):
                    edge = (source, keys[0])
                    if edge not in matches or method == "doi":
                        matches[edge] = dict(evidence, cited=keys[0])
                else:
                    review.append(dict(evidence, candidates=keys))
    if not count:
        reason = next((v for v in skipped.values() if v not in {"no-pdf", "no-references"}), "无可解析书目")
        raise ValueError(f"未能读取任何参考文献，首个问题为 {reason}")
    return {
        "scanned": len(items),
        "references": count,
        "skipped": skipped,
        "review": review,
        "matches": list(matches.values()),
    }


def relations(item):
    values = item["data"].get("relations", {}).get("dc:relation", [])
    if isinstance(values, str):
        values = [values]
    if not isinstance(values, list) or not all(isinstance(u, str) for u in values):
        raise ValueError("未知的 Zotero 关联格式")
    return values


def uri(item):
    return f"http://zotero.org/users/{item['library']['id']}/items/{item['key']}"


def linked(item, other):
    target = uri(other)
    return any(u.rstrip("/").replace("https://", "http://") == target for u in relations(item))


def refresh(client, original):
    item = client.item(original["key"])
    if (
        item["key"] != original["key"]
        or item["library"]["type"] != "user"
        or item["data"].get("deleted")
        or identity(item) != identity(original)
    ):
        raise ValueError("条目身份或题录发生变化，请重新匹配")
    return item


def connect(client, left, right):
    if left["key"] == right["key"] or left["library"]["id"] != right["library"]["id"]:
        raise ValueError("不可跨库或关联自身")
    current = [refresh(client, i) for i in (left, right)]
    changed = 0
    for item, other in (current, current[::-1]):
        if linked(item, other):
            continue
        merged = dict(item["data"].get("relations", {}))
        merged["dc:relation"] = relations(item) + [uri(other)]
        # PATCH only relations and let Zotero reject stale item versions.
        client.update_item({"key": item["key"], "version": item["version"], "relations": merged})
        changed += 1
    for before, other in (current, current[::-1]):
        after = refresh(client, before)
        if not linked(after, other) or not set(relations(before)).issubset(relations(after)):
            raise ValueError("双向关联或原有关联回读失败")
    return ("existing", "repaired", "linked")[changed]


def process(items, report, root, apply):
    client = None
    failed = False
    checked = {}
    for match in report["matches"]:
        a, b = match["citing"], match["cited"]
        left, right = items[a], items[b]
        match["titles"] = [left["data"]["title"], right["data"]["title"]]
        if not apply:
            sides = int(linked(left, right)) + int(linked(right, left))
            match["status"] = ("pending", "one-sided", "existing")[sides]
            continue
        if failed:
            match["status"] = "not-attempted"
            continue
        # The local cache alone must never authorize a permanent relationship.
        if a not in checked:
            checked[a] = references(left, root, fresh=True)
        pdf, refs, error = checked[a]
        if (
            error
            or pdf["sha256"] != match["sha256"]
            or pdf["attachment"] != match["attachment"]
            or match["reference"] not in refs
        ):
            match["status"] = "unverified"
            report["error"] = f"{a} 的引用证据无法复核，请重新扫描"
            failed = True
            continue
        # Persist the direction before a write, including if only one side succeeds.
        path = root / "evidence" / f"{a}-{b}.json"
        store(path, match)
        try:
            if client is None:
                client = library.LocalWriter()
            match["status"] = connect(client, left, right)
        except Exception as exc:  # noqa: BLE001 - sanitize transport and client errors
            # A transport error can occur after either side was already saved.
            match["status"] = "unverified"
            report["error"] = f"{a} / {b}: {type(exc).__name__}，回读双方后重试"
            failed = True
    return not failed


def parse_args(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    scope = parser.add_mutually_exclusive_group(required=True)
    scope.add_argument("--item", dest="items", nargs=1, metavar="KEY", help="Zotero parent item key")
    scope.add_argument("--items", nargs="+", metavar="KEY", help="Zotero parent item keys")
    scope.add_argument("--collection", help="Zotero collection key (direct members)")
    scope.add_argument("--all", action="store_true")
    parser.add_argument("--apply", action="store_true", help="write verified links to local Zotero")
    parser.add_argument("--metadata", type=Path, help="JSON object mapping parent keys to titles for matching")
    parser.add_argument("--output-dir", type=Path, help="directory for cache and evidence")
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if not shutil.which("pdftotext"):
        raise ValueError("请安装 Poppler 的 pdftotext")
    titles = load_titles(args.metadata) if args.metadata else {}
    items = {i["key"]: i for i in library.inventory()}
    libraries = {(i["library"]["type"], i["library"]["id"]) for i in items.values()}
    if len(libraries) != 1 or any(not library.KEY.fullmatch(k) for k in items):
        raise ValueError("缺少唯一的 Zotero 个人库或有效条目键")
    kind, user = libraries.pop()
    if kind != "user" or not isinstance(user, int) or user <= 0:
        raise ValueError("需要已同步的个人库用户 ID，不能用本地别名 0 建立关联")
    selected = select(items, args)
    root = args.output_dir or Path.home() / ".link-paper" / str(user)
    report = scan(items, selected, root, titles)
    report.update(scope=sorted(selected), apply=args.apply, directory=str(root))
    ok = process(items, report, root, args.apply)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError) as exc:
        sys.exit(f"link-paper: {exc}")
