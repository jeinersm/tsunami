"""The coverage floor for the Edge Functions (check_function_coverage.py)."""

import unittest

from check_function_coverage import problems, read_lcov

REPORT = """SF:/repo/supabase/functions/pay/index.ts
BRF:4
BRH:3
LF:10
LH:9
end_of_record
SF:/repo/tests/functions/harness.ts
LF:100
LH:0
end_of_record
"""


class Coverage(unittest.TestCase):
    def test_counts_only_the_edge_functions(self):
        self.assertEqual(read_lcov(REPORT), {"pay/index.ts": {"LF": 10, "LH": 9, "BRF": 4, "BRH": 3}})

    def test_at_the_floor_passes_and_below_it_fails(self):
        files = read_lcov(REPORT)
        self.assertEqual(problems(files, {"pay/index.ts"}, 90.0, 75.0), [])
        self.assertEqual(len(problems(files, {"pay/index.ts"}, 90.1, 75.1)), 2)

    def test_a_function_no_test_loads_fails(self):
        self.assertEqual(
            problems(read_lcov(REPORT), {"pay/index.ts", "new/index.ts"}, 0, 0),
            ["No test runs supabase/functions/new/index.ts."],
        )

    def test_an_empty_report_fails(self):
        self.assertTrue(problems({}, set(), 1, 1))


if __name__ == "__main__":
    unittest.main()
