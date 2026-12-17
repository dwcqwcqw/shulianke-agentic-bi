"""Reconcile the conversion matrix with individual simulated payments."""

from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import duckdb
from jinja2 import Template

from .demo_data import START, CUTOFF, make_data
from .observation import COHORT_COUNTS, OBSERVED_DATASETS
from .scoped_metrics import MERCHANTS, query_metrics


def cohort_sql(mode='calendar', days=0):
    filters = {'operations_date_mode': mode, 'observation_days': days}
    return Template(OBSERVED_DATASETS['reception_cohort_facts']).render(
        filter_values=lambda column, **kwargs: [filters[column]])


class ConversionTest(TestCase):
    @classmethod
    def setUpClass(cls):
        folder = TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        path = Path(folder.name) / 'conversion.duckdb'
        make_data(path)
        cls.db = duckdb.connect(str(path), read_only=True)
        cls.addClassCleanup(cls.db.close)

    def test_multi_year_history(self):
        start, end = map(date.fromisoformat, (START, CUTOFF))
        months = (end.year - start.year) * 12 + end.month - start.month + 1
        self.assertGreaterEqual(months, 23)
        for mode in ('calendar', 'outbound'):
            groups, first, last, count, late_first, late_repeat = self.db.execute(f"""
                WITH cells AS (
                    SELECT cohort_day, reception_mode, observed_age, purchase_age,
                           COUNT(*) FILTER (WHERE purchase_seq = 1) AS firsts,
                           COUNT(*) FILTER (WHERE purchase_seq = 2) AS repeats
                    FROM ({cohort_sql(mode)}) WHERE purchase_seq >= 0 GROUP BY ALL
                )
                SELECT COUNT(*), MIN(cohort_day), MAX(cohort_day), COUNT(DISTINCT left(cohort_day, 7)),
                       COUNT(DISTINCT purchase_age // 30) FILTER (WHERE firsts > 0),
                       COUNT(DISTINCT purchase_age // 30) FILTER (WHERE repeats > 0)
                FROM cells
            """).fetchone()
            self.assertLess(groups, 50000)  # Superset chart row limit
            self.assertEqual((first, last, count), (START, CUTOFF, months))
            self.assertGreaterEqual(min(late_first, late_repeat), 12)
        scoped = query_metrics(list(MERCHANTS), 'overview', 'day', None, None,
                               fields=['visits'], connection=self.db)
        self.assertEqual(len(scoped['rows']), (end - start).days + 1)
        self.assertEqual(sum(row['visits'] for row in scoped['rows']), scoped['summary']['visits'])
        self.assertEqual(self.db.execute("""
            SELECT COUNT(*), MIN(added_on), MAX(added_on) FROM value_fans
        """).fetchone(), (self.db.execute("""
            SELECT COUNT(*) FROM reception_facts WHERE reception_mode = 'AI'
        """).fetchone()[0], start, end))

    def test_one_fan_multiple_orders(self):
        measures = ', '.join(expr for _, expr in COHORT_COUNTS.values())
        actual = self.db.execute(f'SELECT {measures} FROM ({cohort_sql()})').fetchone()
        expected = self.db.execute("""
            SELECT COUNT(*), COUNT(*) FILTER (WHERE orders > 0),
                   COUNT(*) FILTER (WHERE orders > 1), SUM(orders)
            FROM (SELECT r.visitor_id, COUNT(DISTINCT order_id) AS orders
                  FROM reception_facts r LEFT JOIN order_facts USING (visitor_id)
                  GROUP BY 1)
        """).fetchone()
        self.assertEqual(actual, expected)
        fans, first, repeat, deals = actual
        self.assertTrue(fans > first > repeat > 0)
        self.assertGreater(deals, first + repeat)
        for group in ('first_age', 'cohort_day', 'reception'):
            scoped = query_metrics(list(MERCHANTS), 'overview', group, None, None,
                                   fields=list(COHORT_COUNTS), connection=self.db)
            self.assertEqual(tuple(sum(row[key] for row in scoped['rows']) for key in COHORT_COUNTS), expected)

    def test_outbound_cutoff(self):
        for days in (7, 30):
            rows, invalid = self.db.execute(f"""
                SELECT COUNT(*), COUNT(*) FILTER (
                    WHERE purchase_age > observed_age OR observed_age > {days} OR observed_age < 0
                    OR purchase_seq < 0 OR (purchase_seq > 1 AND fan_count <> 0))
                FROM ({cohort_sql('outbound', days)})
            """).fetchone()
            self.assertGreater(rows, 0)
            self.assertEqual(invalid, 0)
