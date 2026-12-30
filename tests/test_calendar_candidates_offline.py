"""Exercise only synthetic temporary stores and mocked responses."""
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import calendar_candidates as candidates
from rolling_calendar import save, read


class CalendarUpdates(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.store = Path(directory.name) / "store"
        self.cache = Path(directory.name) / "cache"
        self.dest = self.store / "calendar-candidates.json"
        self.start, self.end = date(2026, 12, 31), date(2027, 1, 1)
        self.row = dict(code="418A", companyName="Test", quarter=3, end="2026/12",
                        label="2026/12/31", date="2026-12-31", source="fixture", updatedAt="time")

    def update(self, offline=True):
        candidates.update(self.store, self.cache, self.start, self.end, offline=offline)

    def test_duplicate_year_boundary_empty_and_official_hold(self):
        save(self.cache / "2026-12.json", [self.row, self.row])
        save(self.cache / "2027-01.json", [dict(self.row, code="1777", date="2027-01-01"),
                                           dict(self.row, code="1234", date="2027-01-02")])
        self.update()
        before = self.dest.read_bytes()
        self.update()
        self.assertEqual(self.dest.read_bytes(), before)
        rows = read(self.dest)
        self.assertEqual([x["code"] for x in rows], ["1777", "418A"])
        rows[0]["status"] = "official_ir"
        rows[1]["forecastHold"] = True
        save(self.dest, rows)
        self.update()
        self.assertEqual(read(self.dest), rows)
        for month in ["2026-12", "2027-01"]:
            save(self.cache / (month + ".json"), [])
        self.update()
        self.assertEqual(read(self.dest), rows)

    def test_partial_month_failure_resumes_from_cache(self):
        save(self.dest, [])
        with patch.object(candidates, "collect", side_effect=[[self.row], OSError("offline")]):
            with self.assertRaises(OSError):
                self.update(False)
        self.assertEqual(read(self.dest), [])
        with patch.object(candidates, "collect", return_value=[]) as collect:
            self.update(False)
            self.assertEqual(collect.call_count, 1)
            self.assertEqual(collect.call_args.args[0], "2027-01")
        self.assertEqual(len(read(self.dest)), 1)

    def test_retry_delays_and_cache_hit(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b"<html>ok</html>"
        with patch.object(candidates, "urlopen", side_effect=[OSError(), OSError(), response]) as get, \
                patch.object(candidates.time, "sleep") as sleep:
            for _ in range(2):
                candidates.fetch("https://example.invalid/day", self.cache)
            self.assertEqual(get.call_count, 3)
            self.assertEqual([c.args[0] for c in sleep.call_args_list], [1, 2, .4])

    def test_invalid_body_and_reversed_range_are_not_saved(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b""
        with patch.object(candidates, "urlopen", return_value=response):
            with self.assertRaises(ValueError):
                candidates.fetch("https://example.invalid/day", self.cache)
        self.assertFalse(list(self.cache.glob("*.html")))
        with self.assertRaises(ValueError):
            candidates.update(self.store, self.cache, self.end, self.start, offline=True)
        self.assertFalse(self.dest.exists())
