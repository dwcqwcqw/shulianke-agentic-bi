"""Reconcile the conversion matrix with individual simulated payments."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import duckdb
from jinja2 import Template

from .demo_data import make_data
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
