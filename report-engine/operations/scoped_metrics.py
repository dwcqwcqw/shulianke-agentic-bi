"""Read-only reporting for explicitly authorized merchant IDs."""

from datetime import date
from decimal import Decimal

import duckdb

from .demo_data import BOOK_JOURNEY_STAGES, DATABASE, GRADES, book_journey_sql

# These keys are stable access identifiers for the demo merchant dimension.
MERCHANTS = {
    'chenyue': '晨阅教育', 'zhiyuan': '知源课堂', 'chengguang': '橙光教辅',
    'qingshan': '青杉学习', 'haixing': '海星成长',
}
GROUPS = {
    'day': ('CAST(visit_date AS DATE)', '归因日期'),
    'merchant': ('merchant', '商家'),
    'scene': ('scene', '来源场景'),
    'book': ('book', '来源商品'),
    'grade': ('grade', '年级'),
}
REPORTS = {
    'overview': ('经营总览', 'journey', {
        'visits': ('访客人数', 'SUM(visits)'),
        'added': ('新增企微用户', 'SUM(added)'),
        'private_entries': ('进入 AI 私域（预览）', 'SUM(private_entries)'),
        'add_rate': ('访客加企微率（%）', 'ROUND(100.0 * SUM(added) / NULLIF(SUM(visits), 0), 2)'),
        'net_paid': ('累计净支付（元）', 'SUM(net_paid)'),
    }),
    'channels': ('渠道导粉', 'journey', {
        'visits': ('访客人数', 'SUM(visits)'),
        'added': ('新增企微用户', 'SUM(added)'),
        'add_rate': ('访客加企微率（%）', 'ROUND(100.0 * SUM(added) / NULLIF(SUM(visits), 0), 2)'),
    }),
    'payment': ('支付与 LTV', 'fans', {
        'fans': ('新增企微用户', 'COUNT(*)'),
        'buyers': ('购买人数', 'COUNT(*) FILTER (purchase_count > 0)'),
        'repeat_buyers': ('复购人数', 'COUNT(*) FILTER (purchase_count > 1)'),
        'net_paid': ('累计净支付（元）', 'SUM(net_paid)'),
        'net_paid_per_fan': ('单粉净支付（元）', 'ROUND(SUM(net_paid) / NULLIF(COUNT(*), 0), 2)'),
    }),
    'settlement': ('商家分成', 'orders', {
        'paid': ('支付金额（元）', 'SUM(paid)'),
        'refund': ('退款金额（元）', 'SUM(refund)'),
        'net_paid': ('净支付（元）', 'SUM(net_paid)'),
        'merchant_share': ('商家分成（元）', 'SUM(merchant_share)'),
    }),
}


def query_metrics(scope, section, group, start, end):
    if not isinstance(scope, list) or not scope or len(scope) > len(MERCHANTS):
        raise ValueError()
    if not all(isinstance(value, str) and value in MERCHANTS for value in scope):
        raise ValueError()
    if not isinstance(section, str) or section not in REPORTS or not isinstance(group, str):
        raise ValueError()
    if group and group not in GROUPS:
        raise ValueError()
    start = date.fromisoformat(start) if start else None
    end = date.fromisoformat(end) if end else None
    if start and end and start > end:
        raise ValueError()
    title, source, metrics = REPORTS[section]
    public_metrics = [{'id': key, 'label': name} for key, (name, _) in metrics.items()]
    dimension, label = GROUPS.get(group, (None, None))
    allowed = list(dict.fromkeys(MERCHANTS[key] for key in scope))
    selects = ', '.join(f'{sql} AS {key}' for key, (_, sql) in metrics.items())
    params = [allowed, start, start, end, end]
    sql = f"""
        WITH visits AS (
          SELECT * FROM traffic_facts
          WHERE merchant = ANY(?) AND (?::DATE IS NULL OR visit_date::DATE >= ?::DATE)
            AND (?::DATE IS NULL OR visit_date::DATE <= ?::DATE)
        ), orders AS (
          SELECT o.visitor_id, o.visit_date, o.scene, o.merchant, o.book, o.grade,
                 o.paid, o.refund, o.net_paid, o.merchant_share
          FROM settlement_facts AS o INNER JOIN visits AS v USING(visitor_id, merchant)
        ), totals AS (
          SELECT visitor_id, COUNT(*) AS purchase_count, SUM(net_paid) AS net_paid
          FROM orders GROUP BY visitor_id
        ), journey AS (
          SELECT v.*, COALESCE(t.net_paid, 0) AS net_paid,
             (added = 1 AND draw(v.visitor_id, 'private-entry-preview') < .54
              AND added_date::DATE + (hash(v.visitor_id || ':private-entry-delay') % 8)::INT <= cutoff()
              )::INT AS private_entries,
             COALESCE(t.purchase_count, 0) AS purchase_count
          FROM visits AS v LEFT JOIN totals AS t USING(visitor_id)
        ), fans AS (
          SELECT * FROM journey WHERE added = 1
        )
        SELECT {{columns}} FROM {source} {{grouping}}
    """
    def convert(value):
        if isinstance(value, Decimal):
            return float(value)
        if isinstance(value, date):
            return value.isoformat()
        return value

    def rows(cursor):
        columns = [column[0] for column in cursor.description]
        return [dict(zip(columns, map(convert, row))) for row in cursor.fetchall()]

    # The source database is mounted read-only. Request values are bound,
    # and all interpolated SQL originates in the fixed definitions above.
    with duckdb.connect(str(DATABASE), read_only=True) as db:
        summary = rows(db.execute(sql.format(columns=selects, grouping=''), params))[0]
        breakdown = rows(db.execute(sql.format(
            columns=f'{dimension} AS label, {selects}',
            grouping='GROUP BY 1 ORDER BY 1 LIMIT 366',
        ), params)) if dimension else []
        if group == 'grade':
            rank = {grade: index for index, grade in enumerate(GRADES)}
            breakdown.sort(key=lambda row: rank.get(row['label'], len(rank)))
        extent = db.execute('SELECT MIN(visit_date)::DATE, MAX(visit_date)::DATE FROM traffic_facts WHERE merchant = ANY(?)',
                            [allowed]).fetchone()
        funnel = None
        if section == 'overview':
            additions = ', '.join(f'COALESCE(SUM({field}), 0) AS {field}' for field, _, _ in BOOK_JOURNEY_STAGES)
            book_scope = f"""FROM ({book_journey_sql('cutoff()')})
                WHERE merchant = ANY(?) AND (?::DATE IS NULL OR visit_date::DATE >= ?::DATE)
                AND (?::DATE IS NULL OR visit_date::DATE <= ?::DATE)"""
            book_totals = rows(db.execute('SELECT ' + additions + ' ' + book_scope, params))[0]
            summary.update(book_totals)
            public_metrics.extend({'id': field, 'label': label} for field, label, _ in BOOK_JOURNEY_STAGES)
            if dimension:
                grouped = rows(db.execute(f'SELECT {dimension} AS label, {additions} {book_scope} GROUP BY 1', params))
                by_label = {row.pop('label'): row for row in grouped}
                blank = dict.fromkeys(book_totals, 0)
                for row in breakdown:
                    row.update(by_label.get(row['label'], blank))
            amounts = [book_totals[field] for field, _, _ in BOOK_JOURNEY_STAGES]
            funnel = [
                {'label': label, 'unit': unit, 'count': count,
                 'fromPrevious': count / amounts[index - 1] if index and amounts[index - 1] else None}
                for index, ((_, label, unit), count) in enumerate(zip(BOOK_JOURNEY_STAGES, amounts))
            ]
    return {
        'source': title, 'dataType': '演示数据', 'merchants': allowed,
        'start': convert(start or extent[0]), 'end': convert(end or extent[1]),
        'group': label, 'summary': summary, 'rows': breakdown,
        'metrics': public_metrics,
        **({'bookFunnel': funnel} if funnel is not None else {}),
    }
