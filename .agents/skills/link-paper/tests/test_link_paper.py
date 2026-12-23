import json
import sys
import unittest
from argparse import Namespace
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import link_paper as link


def paper(key, title, doi="", year="2023"):
    return {
        "key": key,
        "library": {"id": 123, "type": "user"},
        "version": 7,
        "links": {},
        "data": {
            "title": title,
            "itemType": "journalArticle",
            "DOI": doi,
            "date": year,
            "creators": [{"creatorType": "author", "lastName": "Rathee"}],
            "relations": {},
        },
    }


A = paper(
    "AAAAAAAA",
    "Private Analytics via Streaming, Sketching, and Silently Verifiable Proofs",
    "10.1109/SP54263.2024.00245",
    "2024",
)
B = paper(
    "BBBBBBBB",
    "ELSA: Secure Aggregation for Federated Learning with Malicious Actors",
    "10.1109/SP46215.2023.10179468",
)
C = paper("CCCCCCCC", "On the Size of Pairing-Based Non-interactive Arguments")
REF = (
    "[99] M. Rathee, C. Shen, S. Wagh, and R. A. Popa, “ELSA: Secure aggregation for "
    "federated learning with malicious actors,” in IEEE S&P, 2023."
)
DOI_REF = "[2] Private analytics. https://doi.org/10.1109/sp54263.2024.00245."


class MatchingTests(unittest.TestCase):
    def setUp(self):
        self.items = {i["key"]: i for i in (A, B, C)}
        self.index = link.Index(self.items)

    def test_doi_and_metadata(self):
        self.assertEqual(self.index.match(DOI_REF), ([A["key"]], "doi"))
        self.assertEqual(self.index.match(REF), ([B["key"]], "title-author-year"))
        self.assertIsNone(self.index.match("[37] M. Rathee. Other work in the same field. 2023."))

    def test_joined_author_requires_complete_name(self):
        for first, last in [("Yiping", "Ma"), ("James Henry", "Bell")]:
            item = deepcopy(B)
            item["data"]["creators"] = [{"creatorType": "author", "firstName": first, "lastName": last}]
            index = link.Index({item["key"]: item})
            joined = first.replace(" ", "") + last
            ref = REF.replace("M. Rathee", joined)
            self.assertEqual(index.match(ref)[1], "title-author-year")
            self.assertEqual(index.match(ref.replace("[99]", "[XYZ+23]"))[1], "title-author-year")
            for wrong in ("Other" + last, joined + "son", "Van" + joined, "J. Doe, " + joined):
                self.assertEqual(index.match(ref.replace(joined, wrong))[1], "check-metadata")
            self.assertEqual(index.match(ref.replace("2023", "2022"))[1], "check-metadata")
            self.assertEqual(index.match(ref + " doi:10.1234/other")[1], "doi-conflict")

    def test_unnumbered_reference_with_year_suffix(self):
        ref = "Rathee, M. ELSA: Secure Aggregation for Federated Learning with Malicious Actors. In IEEE S&P, 2023a."
        self.assertEqual(self.index.match(ref), ([B["key"]], "title-author-year"))

    def test_review_only(self):
        for ref in (
            REF.replace("2023", "2021"),
            REF.replace("Rathee", "Doe"),
            REF.replace("ELSA:", "Further improvements to ELSA:"),
            REF.replace("ELSA:", "Comments: ELSA:"),
            REF + " doi:10.1234/different",
        ):
            self.assertIn(self.index.match(ref)[1], ("check-metadata", "doi-conflict"))
        self.assertEqual(self.index.match(REF + DOI_REF)[1], "ambiguous")
        duplicate = dict(B, key="DDDDDDDD")
        index = link.Index({**self.items, duplicate["key"]: duplicate})
        self.assertEqual(index.match(REF)[1], "ambiguous")
        self.assertEqual(index.match(B["data"]["DOI"])[1], "ambiguous")

    def test_scope(self):
        self.items = deepcopy(self.items)
        for key in ("AAAAAAAA", "BBBBBBBB"):
            self.items[key]["data"]["collections"] = ["ZZZZZZZZ"]
        for opts, keys in (
            ({"item": "BBBBBBBB"}, {"BBBBBBBB"}),
            ({"item": "AAAAAAAA"}, {"AAAAAAAA"}),
            ({"collection": "ZZZZZZZZ"}, {"AAAAAAAA", "BBBBBBBB"}),
            ({"all": True}, set(self.items)),
        ):
            args = Namespace(**dict({"all": False, "collection": None, "item": None}, **opts))
            self.assertEqual(link.select(self.items, args), keys)
        with self.assertRaises(ValueError):
            link.select(self.items, Namespace(all=False, collection=None, item="XXXXXXXX"))

    def test_reverse_lookup_and_deduplication(self):
        def lookup(item, root):
            refs = {
                "AAAAAAAA": [REF, REF, DOI_REF],
                "BBBBBBBB": [DOI_REF],
                "CCCCCCCC": [DOI_REF, REF.replace("2023", "2022")],
            }
            return {"attachment": "PDF01234", "sha256": "test"}, refs[item["key"]], None

        with patch.object(link, "references", lookup):
            report = link.scan(self.items, {"BBBBBBBB"}, None)
        self.assertEqual(
            [(x["citing"], x["cited"]) for x in report["matches"]],
            [("AAAAAAAA", "BBBBBBBB"), ("BBBBBBBB", "AAAAAAAA")],
        )
        self.assertEqual([x["citing"] for x in report["review"]], ["CCCCCCCC"])
        with patch.object(link.library, "LocalWriter", side_effect=AssertionError):
            self.assertTrue(link.process(self.items, report, None, False))
        self.assertEqual(report["matches"][0]["status"], "pending")


class Library:
    def __init__(self):
        self.items = {i["key"]: deepcopy(i) for i in (A, B)}
        self.writes = []

    def item(self, key):
        return deepcopy(self.items[key])

    def update_item(self, data):
        self.writes.append(data)
        key = data["key"]
        item = self.items[key]
        if data["version"] != item["version"]:
            raise ValueError("stale")
        item["version"] += 1
        item["data"]["relations"] = deepcopy(data["relations"])


class WriteTests(unittest.TestCase):
    def test_merge_both_sides_and_rerun(self):
        lib = Library()
        lib.items[A["key"]]["data"]["relations"] = {"dc:relation": link.uri(C), "owl:sameAs": "keep"}
        self.assertEqual(link.connect(lib, A, B), "linked")
        self.assertEqual(link.connect(lib, A, B), "existing")
        self.assertEqual(len(lib.writes), 2)
        self.assertEqual(set(lib.writes[0]), {"key", "version", "relations"})
        self.assertEqual(
            lib.writes[0]["relations"],
            {
                "dc:relation": [link.uri(C), "http://zotero.org/users/123/items/BBBBBBBB"],
                "owl:sameAs": "keep",
            },
        )
        self.assertEqual(lib.writes[1]["relations"]["dc:relation"], [link.uri(A)])

    def test_partial_failure_preserves_evidence_and_can_resume(self):
        lib = Library()
        items = {i["key"]: i for i in (A, B)}
        pdf = {"attachment": "PDF01234", "sha256": "test"}
        report = {"matches": [{"citing": A["key"], "cited": B["key"], "reference": REF, **pdf}]}
        save = lib.update_item

        def fail_second(data):
            if data["key"] == "BBBBBBBB":
                raise TimeoutError
            save(data)

        with TemporaryDirectory() as tmp, patch.object(link.library, "LocalWriter", return_value=lib):
            with (
                patch.object(link, "references", return_value=(pdf, [REF], None)),
                patch.object(lib, "update_item", fail_second),
            ):
                self.assertFalse(link.process(items, report, Path(tmp), True))
            self.assertEqual(report["matches"][0]["status"], "unverified")
            evidence = json.loads((Path(tmp) / "evidence/AAAAAAAA-BBBBBBBB.json").read_text())
            self.assertEqual(evidence["reference"], REF)
            self.assertEqual(link.connect(lib, A, B), "repaired")
            self.assertEqual(len(lib.writes), 2)

    def test_changed_source_never_opens_writer(self):
        report = {"matches": [{"citing": A["key"], "cited": B["key"], "reference": REF, "sha256": "old"}]}
        with (
            patch.object(link, "references", return_value=({"sha256": "new"}, [], None)),
            patch.object(link.library, "LocalWriter", side_effect=AssertionError) as writer,
        ):
            self.assertFalse(link.process({i["key"]: i for i in (A, B)}, report, None, True))
            writer.assert_not_called()
            self.assertEqual(report["matches"][0]["status"], "unverified")

    def test_change_of_identity_or_failed_readback(self):
        lib = Library()
        lib.items["BBBBBBBB"]["data"]["title"] = "another paper"
        with self.assertRaises(ValueError):
            link.connect(lib, A, B)
        self.assertFalse(lib.writes)
        lib = Library()
        with patch.object(lib, "update_item", return_value=True), self.assertRaises(ValueError):
            link.connect(lib, A, B)
        with self.assertRaises(ValueError):
            link.connect(lib, A, A)
        with self.assertRaises(ValueError):
            link.connect(lib, A, dict(B, library={"id": 987, "type": "user"}))
