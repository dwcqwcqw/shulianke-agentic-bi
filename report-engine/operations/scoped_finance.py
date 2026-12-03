"""Scoped summaries for the finance ledger and the consolidated profit view."""

from .row_access import row_predicate
from .finance import COMPANY_ENTITY, FINANCE_LEDGER_SQL, FINANCE_PROFIT_SQL, FINANCE_START


FINANCE_GROUPS = {
    'day': ('visit_date::DATE', '自然日'), 'month': ("strftime(visit_date, '%Y-%m')", '月份'),
    'quarter': ("YEAR(visit_date) || ' Q' || QUARTER(visit_date)", '季度'),
    'year': ('YEAR(visit_date)::VARCHAR', '年度'), 'grade': ('grade', '年级'), 'merchant': ('merchant', '商家'),
    'business_unit': ('business_unit', '事业部'), 'category': ('sold_category', '商品类型'),
    'sold_product': ('sold_product', '售卖商品'), 'rate_band': ('rate_band', '结算年级'),
    'finance_status': ('finance_status', '结算状态'), 'entity': ('entity', '核算主体'),
}
LEDGER_METRICS = {
    'sales_received': ('销售收款（元）', 'SUM(sales_received)'),
    'sales_refund': ('销售退款（元）', 'SUM(sales_refund)'),
    'net_sales': ('净销售收入（元）', 'SUM(net_sales)'),
    'leads': ('确认导粉量', 'SUM(leads)'),
    'lead_price': ('内部结算单价（元/人）', 'SUM(settlement_due) / NULLIF(SUM(leads), 0)'),
    'settlement_due': ('应结算金额（元）', 'SUM(settlement_due)'),
    'settlement_paid': ('已支付（元）', 'SUM(settlement_paid)'),
    'settlement_pending': ('待支付（元）', 'SUM(settlement_pending)'),
}
PROFIT_METRICS = {
    'revenue': ('核算收入（元）', 'SUM(revenue)'),
    'net_profit': ('净利（元）', 'SUM(net_profit)'),
    'internal_cost': ('内部结算支出（元）', 'SUM(internal_cost)'),
    'merchant_cost': ('合作商家分成（元）', 'SUM(merchant_cost)'),
    'token_cost': ('Token 成本（元）', 'SUM(token_cost)'),
    'platform_cost': ('书链客人员及机器成本（元）', 'SUM(platform_cost)'),
    'sales_people_cost': ('商务销售及人工成本（元）', 'SUM(sales_people_cost)'),
}
DATE_SCOPE = """merchant = ANY(?) AND (?::DATE IS NULL OR visit_date::DATE >= ?::DATE)
                    AND (?::DATE IS NULL OR visit_date::DATE <= ?::DATE)"""


def query_finance(db, group, allowed, start, end, fields, read_rows, products=None):
    column, label = FINANCE_GROUPS.get(group, (None, None))
    filtered_products = products and any(items != ['*'] for items in products.values())
    if filtered_products:
        fields = set(fields) & {'sales_received', 'sales_refund', 'net_sales'}
    condition_sql, product_params = row_predicate(products, 'sold_product')
    params = [allowed, start, start, end, end, *product_params]
    summary, groups, columns = {}, {}, []
    for relation, metrics, profit in ((FINANCE_LEDGER_SQL, LEDGER_METRICS, False),
                                       (FINANCE_PROFIT_SQL, PROFIT_METRICS, True)):
        selected = {key: value for key, value in metrics.items() if key in fields}
        if not selected:
            continue
        sql = ', '.join(f'{expr} AS {key}' for key, (_, expr) in selected.items())
        predicate = f'{DATE_SCOPE} AND {condition_sql}'
        company = f" AND entity = '{COMPANY_ENTITY}'" if profit else ''
        summary.update(read_rows(db.execute(
            f'SELECT {sql} FROM ({relation}) WHERE {predicate}{company}', params))[0])
        columns.extend({'id': key, 'label': name} for key, (name, _) in selected.items())
        eligible = (group in {'day', 'month', 'quarter', 'year', 'merchant', 'category', 'grade', 'entity'}
                    if profit else group != 'entity')
        if not column or not eligible:
            continue
        condition = company if group != 'entity' else ''
        if group in {'finance_status', 'sold_product'}:
            condition += f" AND {column} <> '—'"
        for item in read_rows(db.execute(f"""
            SELECT {column} AS label, {sql} FROM ({relation})
            WHERE {predicate}{condition} GROUP BY 1 ORDER BY 1 LIMIT 366
        """, params)):
            groups.setdefault(item['label'], {}).update(item)
    cutoff = db.execute('SELECT cutoff()').fetchone()[0]
    return {
        'source': '分成结算', 'dataType': '演示数据', 'merchants': allowed,
        'start': start.isoformat() if start else FINANCE_START,
        'end': (end or cutoff).isoformat(),
        'group': label, 'summary': summary, 'metrics': columns,
        'rows': [groups[key] for key in sorted(groups)],
    }
