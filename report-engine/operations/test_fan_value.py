"""Verify both user-facing fan value measures on freshly seeded data."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import duckdb

from .demo_data import make_data
from .observation import CALENDAR_VALUE_SQL
from .production_value import JUNIOR, PRIMARY, SENIOR, VALUE_METRICS


class FanValueTest(TestCase):
    def test_weighted_stage_averages(self):
        reports = {
            'overview': f'SELECT SUM(platform_share) / SUM(fan_count) FROM ({CALENDAR_VALUE_SQL})',
            'payment': f"SELECT {VALUE_METRICS['value_per_fan'][1]} FROM value_events",
        }
        with TemporaryDirectory() as folder:
            for bawan in (False, True):
                path = Path(folder) / f'{bawan}.duckdb'
                make_data(path, bawan=bawan)
                with duckdb.connect(str(path), read_only=True) as con:
                    for report, sql in reports.items():
                        for grades, target in ((PRIMARY, 3), (JUNIOR, 2), (SENIOR, 2)):
                            with self.subTest(bawan=bawan, report=report, stage=grades[0]):
                                result = con.execute(sql + ' WHERE grade = ANY(?)', [list(grades)]).fetchone()[0]
                                self.assertAlmostEqual(result, target * (0.9 if bawan else 1), places=2)
