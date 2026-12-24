import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from bibliography import parse


class BibliographyTests(unittest.TestCase):
    def test_columns_footers_and_appendix(self):
        text = """[1] This paragraph cites unrelated works.
R EFERENCES
[1] Alice. Secure aggre-
gation, 2021.
14 1974
Authorized licensed use limited to: University.
\f[2]
Bob. Veriﬁable learning, 2022.
Appendix A.
[3] This is a discussion of another paper."""
        self.assertEqual(
            parse(text), ["[1] Alice. Secure aggregation, 2021.", "[2] Bob. Verifiable learning, 2022."]
        )

    def test_period_numbers_and_biography(self):
        text = """7. Bibliography
1. Smith, B. (2023). Some title.
2. Wang, H. Some other title. 2022.
Wang received the BS degree in 2012."""
        self.assertEqual(parse(text), text.splitlines()[1:3])

    def test_no_reliable_list(self):
        self.assertEqual(parse("[1] First paragraph.\n[2] Second paragraph."), [])
        self.assertEqual(parse("References\n[1] First paragraph on a subject.\n[3] Third."), [])

    def test_single_ieee_reference_requires_bibliographic_evidence(self):
        ref = "[1] R. Snow and B. Pine, “Winds in Imaginary Orchards,” Example Journal, 2024."
        self.assertEqual(parse("References\n" + ref), [ref])
        self.assertEqual(parse("References\n" + ref + "\n[3] Out of order."), [])
        self.assertEqual(parse("References\n[1] describes a system proposed in 2024."), [])

    def test_keys_and_split_superscript(self):
        text = """References
[BCG+
13] Some authors. A paper. 2013.
[AF07] Other authors. A paper. 2007.
[TN1(2013)] A paper with a year. 2013.
[Dai et al.(2020)] Another paper. 2020.
A PROOFS OF THEOREMS
[AF07] should not be included."""
        refs = parse(text)
        self.assertEqual(len(refs), 4)
        self.assertTrue(refs[0].startswith("[BCG+13]"))
        self.assertTrue(refs[-1].endswith("2020."))

    def test_numbered_list_keeps_wrapped_page_ranges(self):
        for label in ("[{}]", "{}."):
            first, second, third = (label.format(i) for i in (1, 2, 3))
            text = f"""References
{first} B. Lee. Title of the first work, pages 319–
353. Springer, 2025.
{second} C. Jones. Another study, 2022.
{third} Y. Ma. A work on aggregation, 2023.
Appendix A
[4] A discussion rather than another citation."""
            refs = parse(text)
            self.assertEqual(len(refs), 3)
            self.assertTrue(refs[0].endswith("319–353. Springer, 2025."))
            self.assertEqual(refs[-1], text.splitlines()[4])

    def test_surname_first_list_ends_before_protocol_steps(self):
        text = """Running title
References
Li, J., Wu, M., and
Bell, J. H. Verifiable aggregation. In
IEEE S&P, 2020.
Ma, Y. A second work with a long
9
\fRunning title
title. In ACM CCS, pp. 17–21, 2023a.
A. Related Works
1. Setup. Choose parameters, 2024.
2. Verify. Return the result, 2024."""
        self.assertEqual(
            parse(text),
            [
                "Li, J., Wu, M., and Bell, J. H. Verifiable aggregation. In IEEE S&P, 2020.",
                "Ma, Y. A second work with a long title. In ACM CCS, pp. 17–21, 2023a.",
            ],
        )

    def test_unknown_style_cannot_restart_at_appendix(self):
        self.assertEqual(
            parse("""References
A list without recognizable citation markers.
A. Supplementary Material
1. Setup the public parameters
2. Execute the protocol"""),
            [],
        )
