"""Summarize synthetic activity using the calendar date of each event."""

import argparse
from decimal import Decimal
import json
from pathlib import Path

import duckdb

from demo_data import CUTOFF, DATABASE, REFUND_POST_DAYS, START


METRICS = (
    ('added', '当日加企微人数', 'INT'),
    ('ai_replied', '当日 AI 接待人数', 'INT'),
    ('buyers', '当日支付人数', 'INT'),
    ('first_buyers', '当日首购人数', 'INT'),
    ('orders', '当日支付笔数', 'INT'),
    ('paid', '当日实付（元）', 'DECIMAL(12,2)'),
    ('refund', '当日退款（元）', 'DECIMAL(12,2)'),
    ('net_paid', '当日 AI 净收入（元）', 'DECIMAL(12,2)'),
)

DAILY_EVENTS_SQL = f"""
WITH additions AS (
    SELECT added_on AS day, COUNT(*)::INT AS added FROM reception_facts GROUP BY day
), replies AS (
    SELECT first_replied_on AS day, COUNT(*)::INT AS ai_replied
    FROM reception_facts WHERE reception_mode = 'AI' AND first_replied_on IS NOT NULL GROUP BY day
), payments AS (
    SELECT pay_day AS day, COUNT(DISTINCT visitor_id)::INT AS buyers,
           COUNT(*) FILTER (WHERE order_index = 1)::INT AS first_buyers,
           COUNT(*)::INT AS orders, SUM(paid) AS paid
    FROM order_facts GROUP BY day
), refunds AS (
    SELECT pay_day + {REFUND_POST_DAYS} AS day, SUM(refund) AS refund
    FROM order_facts WHERE refund > 0 GROUP BY day
), calendar AS (
    SELECT d::DATE AS day FROM generate_series(DATE '{START}', DATE '{CUTOFF}', INTERVAL 1 DAY) days(d)
)
SELECT strftime(day, '%Y-%m-%d') AS label,
       COALESCE(added, 0) AS added, COALESCE(ai_replied, 0) AS ai_replied,
       COALESCE(buyers, 0) AS buyers, COALESCE(first_buyers, 0) AS first_buyers,
       COALESCE(orders, 0) AS orders,
       COALESCE(paid, 0)::DECIMAL(12,2) AS paid,
       COALESCE(refund, 0)::DECIMAL(12,2) AS refund,
       (COALESCE(paid, 0) - COALESCE(refund, 0))::DECIMAL(12,2) AS net_paid
FROM calendar LEFT JOIN additions USING (day) LEFT JOIN replies USING (day)
LEFT JOIN payments USING (day) LEFT JOIN refunds USING (day)
ORDER BY day DESC
"""


def sample(connection):
    columns = ['label', *(key for key, _, _ in METRICS)]
    rows = [dict(zip(columns, values)) for values in connection.execute(DAILY_EVENTS_SQL).fetchall()]
    return {
        'source': '按日经营事件',
        'group': '自然日',
        'metrics': [{'id': key, 'label': label} for key, label, _ in METRICS],
        'chart': 'net_paid',
        'rows': rows,
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    with duckdb.connect(str(DATABASE), read_only=True) as connection:
        args.output.write_text(json.dumps(sample(connection), ensure_ascii=False, indent=2,
                                         default=lambda value: float(value) if isinstance(value, Decimal) else value) + '\n')
