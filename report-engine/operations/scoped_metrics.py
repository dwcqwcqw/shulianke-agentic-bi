"""Read-only reporting for explicitly authorized merchant IDs."""

from contextlib import nullcontext
from datetime import date
from decimal import Decimal

import duckdb

from .demo_data import BOOK_JOURNEY_STAGES, DATABASE, GRADES, book_journey_sql
from .observation import CALENDAR_VALUE_SQL
from .row_access import normalize_row_scope, row_predicate
from .scoped_finance import DATE_SCOPE, FINANCE_GROUPS, query_finance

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
        'private_rate': ('企微进 AI 私域率（%）', '100.0 * SUM(private_entries) / NULLIF(SUM(added), 0)'),
    }),
    'channels': ('流量分析', 'journey', {
        'visits': ('访客人数', 'SUM(visits)'),
        'added': ('新增企微用户', 'SUM(added)'),
        'add_rate': ('访客加企微率（%）', 'ROUND(100.0 * SUM(added) / NULLIF(SUM(visits), 0), 2)'),
        'pageviews': ('浏览次数', 'SUM(pageviews)'),
        'avg_seconds': ('人均停留秒数', 'AVG(active_seconds)'),
        'eligible': ('可导粉人数', 'SUM(eligible)'),
        'mature_added': ('成熟新增人数', 'SUM(mature_added)'),
        'conversion': ('可导粉转化率（%）', '100.0 * SUM(mature_added) / NULLIF(SUM(mature_eligible), 0)'),
    }),
    'payment': ('产值明细', 'fans', {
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


OVERVIEW_VALUE = {
    'ai_revenue': ('累计 AI 收入（元）', 'SUM(ai_revenue)'),
    'platform_share_per_fan': ('单粉产值（元/人）', 'SUM(platform_share) / NULLIF(SUM(fan_count), 0)'),
    'ai_token_cost': ('Token 成本（元）', 'ROUND(SUM(ai_token_cost), 2)'),
    'gross_margin': ('毛利率（%）', '100.0 * (SUM(ai_revenue) - SUM(ai_token_cost)) / NULLIF(SUM(ai_revenue), 0)'),
}


def read_rows(cursor):
    columns = [column[0] for column in cursor.description]

    def convert(value):
        if isinstance(value, Decimal):
            return float(value)
        if isinstance(value, date):
            return value.isoformat()
        return value

    return [dict(zip(columns, map(convert, row))) for row in cursor.fetchall()]


def metric_columns(metrics):
    return [{'id': key, 'label': name} for key, (name, _) in metrics.items()]


def query_metrics(scope, section, group, start, end, fields=None, connection=None, row_products=None):
    if not isinstance(scope, list) or not scope or len(scope) > len(MERCHANTS):
        raise ValueError()
    if not all(isinstance(value, str) and value in MERCHANTS for value in scope):
        raise ValueError()
    if not isinstance(section, str) or section not in REPORTS or not isinstance(group, str):
        raise ValueError()
    finance = section == 'settlement' and fields is not None
    group_options = FINANCE_GROUPS if finance else GROUPS
    if group and group not in group_options:
        raise ValueError()
    start = date.fromisoformat(start) if start else None
    end = date.fromisoformat(end) if end else None
    if start and end and start > end:
        raise ValueError()
    allowed = list(dict.fromkeys(MERCHANTS[key] for key in scope))
    products = normalize_row_scope(row_products, allowed)
    if fields is not None and (not isinstance(fields, list) or any(not isinstance(field, str) for field in fields)):
        raise ValueError()
    database = nullcontext(connection) if connection is not None else duckdb.connect(str(DATABASE), read_only=True)
    if finance:
        with database as db:
            return query_finance(db, group, allowed, start, end, fields, read_rows, products)
    title, source, metrics = REPORTS[section]
    public_metrics = metric_columns(metrics)
    dimension, label = GROUPS.get(group, (None, None))
    selects = ', '.join(f'{sql} AS {key}' for key, (_, sql) in metrics.items())
    product_sql, product_params = row_predicate(products, 'book')
    params = [allowed, start, start, end, end, *product_params]
    sql = f"""
        WITH visits AS (
          SELECT * FROM traffic_facts
          WHERE merchant = ANY(?) AND (?::DATE IS NULL OR visit_date::DATE >= ?::DATE)
            AND (?::DATE IS NULL OR visit_date::DATE <= ?::DATE) AND {product_sql}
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
    # The source database is mounted read-only. Request values are bound,
    # and all interpolated SQL originates in the fixed definitions above.
    with database as db:
        summary = read_rows(db.execute(sql.format(columns=selects, grouping=''), params))[0]
        breakdown = read_rows(db.execute(sql.format(
            columns=f'{dimension} AS label, {selects}',
            grouping='GROUP BY 1 ORDER BY 1 LIMIT 366',
        ), params)) if dimension else []
        if group == 'grade':
            rank = {grade: index for index, grade in enumerate(GRADES)}
            breakdown.sort(key=lambda row: rank.get(row['label'], len(rank)))
        extent = db.execute('SELECT MIN(visit_date)::DATE, MAX(visit_date)::DATE FROM traffic_facts WHERE merchant = ANY(?)',
                            [allowed]).fetchone()
        funnel = None
        if section == 'overview' and fields is not None:
            value_metrics = {key: metric for key, metric in OVERVIEW_VALUE.items() if key in fields}
            if value_metrics:
                measures = ', '.join(f'{expr} AS {key}' for key, (_, expr) in value_metrics.items())
                relation = f'FROM ({CALENDAR_VALUE_SQL}) WHERE {DATE_SCOPE} AND {product_sql}'
                value = read_rows(db.execute(f'SELECT {measures} {relation}', params))[0]
                summary.update(value)
                public_metrics.extend(metric_columns(value_metrics))
                if dimension:
                    value_groups = read_rows(db.execute(f'SELECT {dimension} AS label, {measures} {relation} GROUP BY 1', params))
                    matching = {row['label']: row for row in value_groups}
                    for row in breakdown:
                        row.update(matching.get(row['label'], {}))
        if section == 'overview':
            additions = ', '.join(f'COALESCE(SUM({field}), 0) AS {field}' for field, _, _ in BOOK_JOURNEY_STAGES)
            book_scope = f"""FROM ({book_journey_sql('cutoff()')})
                WHERE merchant = ANY(?) AND (?::DATE IS NULL OR visit_date::DATE >= ?::DATE)
                AND (?::DATE IS NULL OR visit_date::DATE <= ?::DATE) AND {product_sql}"""
            book_totals = read_rows(db.execute('SELECT ' + additions + ' ' + book_scope, params))[0]
            summary.update(book_totals)
            public_metrics.extend({'id': field, 'label': label} for field, label, _ in BOOK_JOURNEY_STAGES)
            if dimension:
                grouped = read_rows(db.execute(f'SELECT {dimension} AS label, {additions} {book_scope} GROUP BY 1', params))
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
        'start': (start or extent[0]).isoformat(), 'end': (end or extent[1]).isoformat(),
        'group': label, 'summary': summary, 'rows': breakdown,
        'metrics': public_metrics,
        **({'bookFunnel': funnel} if funnel is not None else {}),
    }
