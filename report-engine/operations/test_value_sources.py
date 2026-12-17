"""Reconcile merchant and acquisition-product attribution against orders."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import duckdb
from jinja2 import Template

from .demo_data import make_data, MERCHANTS
from .production_value import (ACTIVITY, GRADES, PRODUCTS, SOURCES, VALUE_DATASETS,
                               VALUE_METRICS, query_value_report)


class ValueSourceTest(TestCase):
    @classmethod
    def setUpClass(cls):
        folder = TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        path = Path(folder.name) / 'value.duckdb'
        make_data(path)
        cls.db = duckdb.connect(str(path), read_only=True)
        cls.addClassCleanup(cls.db.close)

    def test_all_sources_match_orders(self):
        merchants = [name for name, *_ in MERCHANTS]
        report = query_value_report(self.db, merchants, mode='calendar')
        rows = report['sources']
        self.assertEqual(sum(row['fans'] for row in rows), report['summary']['fans'])
        self.assertTrue(any(row['lead_product'] == '未识别引流商品' for row in rows))
        for name in merchants:
            for channel, key in [('直播', 'live'), ('企微', 'wecom')]:
                buyers, amount, rebate = self.db.execute("""
                    SELECT COUNT(DISTINCT fan_id), SUM(unit_price), SUM(unit_rebate)
                    FROM value_orders JOIN value_fans USING (fan_id)
                    WHERE merchant = ? AND sale_channel = ?
                """, [name, channel]).fetchone()
                self.assertGreater(buyers, 0)
                for metric, expected in [('buyers', buyers), ('gmv', amount), ('rebate', rebate)]:
                    self.assertAlmostEqual(sum(r[f'{key}_{metric}'] for r in rows if r['merchant'] == name),
                                           float(expected))
        for row in rows:
            self.assertAlmostEqual(row['rebate_total'], row['wecom_rebate'] + row['live_rebate'])
            self.assertAlmostEqual(row['value_per_fan'], row['rebate_total'] / row['fans'])
        self.assertTrue(any(r['buyers'] < r['wecom_buyers'] + r['live_buyers'] for r in rows))

    def test_native_and_scoped_filters_match(self):
        merchant, lead, product = self.db.execute("""
            SELECT merchant, lead_product, product FROM value_events
            WHERE event = 'pay' AND sale_channel = '直播' AND lead_product <> '未识别引流商品'
            GROUP BY ALL ORDER BY COUNT(*) DESC LIMIT 1
        """).fetchone()
        for mode in ('calendar', 'cohort'):
            filters = {'operations_date_mode': mode, 'observation_days': 30, 'value_end': 20261125}
            report = query_value_report(self.db, [merchant], mode=mode, days=30, end='2026-11-25',
                                        lead_product=lead, product=product, row_products={merchant: [product]})
            self.assertEqual(report['products'], [product])
            self.assertEqual(len(report['sources']), 1)
            for key, template in VALUE_DATASETS.items():
                if key in {GRADES, PRODUCTS, SOURCES}:
                    continue
                relation = Template(template).render(filter_values=lambda col, **kwargs: [filters[col]])
                metric = VALUE_METRICS['rebate_total'][1] if key == ACTIVITY else 'COUNT(*)'
                result = self.db.execute(f"""
                    SELECT {metric} FROM ({relation})
                    WHERE merchant = ? AND lead_product = ? AND product = ?
                """, [merchant, lead, product]).fetchone()[0]
                if key == ACTIVITY:
                    self.assertAlmostEqual(float(result), report['summary']['rebate_total'])
                    self.assertAlmostEqual(float(result), report['sources'][0]['rebate_total'])
        with self.assertRaises(ValueError):
            query_value_report(self.db, [merchant], mode='calendar', lead_product='无关商品')
