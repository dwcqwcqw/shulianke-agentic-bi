"""Simulated sales, lead settlement and consolidated profit on a calendar basis."""

if __package__:
    from .observation import DEMO_TOKEN_SHARE
else:
    from observation import DEMO_TOKEN_SHARE

FINANCE_LEDGER = 'finance_ledger_facts'
FINANCE_PROFIT = 'finance_profit_facts'
FINANCE_COMMERCE = 'finance_merchant_options'
FINANCE_UNITS = 'finance_business_unit_options'
FINANCE_PRODUCTS = 'finance_product_options'
FINANCE_STATUSES = 'finance_status_options'
FINANCE_RATES = 'finance_grade_rates'
FINANCE_START = '2025-01-01'
PLATFORM_ENTITY = '书链客'
COMPANY_ENTITY = '公司合并'
ANNUAL_PLATFORM_COST = 10_000_000
ANNUAL_PARTNER_COSTS = {'书链': 5_000_000, '书链通': 2_000_000}

GRADE_RATES = (
    ('幼儿', ('幼儿小班', '幼儿中班', '幼儿大班'), '2.00'),
    ('1–2 年级', ('一年级', '二年级'), '2.00'),
    ('3 年级', ('三年级',), '1.20'),
    ('4 年级', ('四年级',), '0.80'),
    ('5–6 年级', ('五年级', '六年级'), '0.60'),
    ('初高中', ('初一', '初二', '初三', '高中一年级', '高中二年级', '高中三年级'), '1.00'),
)
GRADE_VALUES = ', '.join(f"('{grade}', '{band}', {price}::DECIMAL(12,2))"
                         for band, grades, price in GRADE_RATES for grade in grades)
RATE_BANDS = ', '.join(f"({rank}, '{band}', {price}::DECIMAL(12,2))"
                        for rank, (band, _, price) in enumerate(GRADE_RATES, 1))
FINANCE_RATES_SQL = f"""
SELECT grades.grade, grades.grade_rank, bands.rate_rank, bands.rate_band, bands.lead_price
FROM grade_filter_options grades
JOIN (VALUES {GRADE_VALUES}) known(grade, rate_band, lead_price) USING (grade)
JOIN (VALUES {RATE_BANDS}) bands(rate_rank, rate_band, lead_price) USING (rate_band, lead_price)
"""
FINANCE_COMMERCE_SQL = (
    "SELECT DISTINCT business_unit, merchant FROM merchants "
    f"UNION ALL SELECT '{PLATFORM_ENTITY}', merchant FROM merchants"
)
FINANCE_UNITS_SQL = f"SELECT DISTINCT business_unit FROM ({FINANCE_COMMERCE_SQL}) UNION ALL SELECT '全部'"
FINANCE_STATUSES_SQL = "SELECT * FROM (VALUES ('已支付'), ('待支付')) AS statuses(finance_status)"

# Demo SKU prices and conversion counts per thousand acquired leads.
PRODUCTS = (
    ('图书', '学科同步练习册', 69, 14),
    ('图书', '阶段提升训练册', 99, 10),
    ('在线课程', '入门体验课', 79, 9),
    ('在线课程', '专项提升课', 239, 4),
    ('在线课程', '系统进阶课', 449, 2),
    ('学习 App 订阅', '词汇学习月订阅', 59, 7),
    ('学习 App 订阅', '智能练习季订阅', 139, 5),
)
PRODUCT_VALUES = ', '.join(f"('{category}', '{product}', {price}, {conversion})"
                           for category, product, price, conversion in PRODUCTS)
PRODUCT_CATALOG = f"(VALUES {PRODUCT_VALUES}) AS products(sold_category, sold_product, price, conversion)"
FINANCE_PRODUCTS_SQL = f"SELECT sold_category, sold_product FROM {PRODUCT_CATALOG}"
FINANCE_CALENDAR = f"generate_series(DATE '{FINANCE_START}', cutoff(), INTERVAL 1 DAY)"

# Aggregated demo events keep the volume scenario independent from the visitor-level dashboards.
FINANCE_LEDGER_SQL = f"""
WITH acquired AS (
    SELECT d::DATE AS day, m.business_unit, m.merchant, rates.grade, rates.rate_band, rates.lead_price,
           rates.rate_rank, (620 + hash(d, m.mid, rates.grade, 'finance-leads') % 281)::INT AS leads,
           last_day(d) + 11 AS scheduled_on
    FROM {FINANCE_CALENDAR} AS days(d)
    CROSS JOIN merchants m
    CROSS JOIN ({FINANCE_RATES_SQL}) rates
), purchases AS (
    SELECT day, business_unit, merchant, grade, rate_band, sold_category, sold_product, price,
           (leads * (conversion + (hash(day, merchant, grade, sold_product) % 3)) // 1000)::INT AS orders
    FROM acquired CROSS JOIN {PRODUCT_CATALOG}
), receipts AS (
    SELECT *, ((orders * (1 + hash(day, merchant, grade, sold_product, 'refund') % 4)
        + hash(day, merchant, grade, sold_product, 'refund-remainder') % 100) // 100)::INT AS refunds
    FROM purchases
), sales AS (
    SELECT day, business_unit, merchant, grade, rate_band, sold_category, sold_product,
           '销售' AS event_kind, '—' AS finance_status, '—' AS finance_paid_day,
           0 AS leads, 0 AS lead_price, 0 AS rate_rank, orders * price AS sales_received, refunds * price AS sales_refund,
           (orders - refunds) * price AS net_sales,
           CASE WHEN sold_category <> '图书' THEN net_sales * {DEMO_TOKEN_SHARE} ELSE 0 END AS token_cost,
           0 AS settlement_due, 0 AS settlement_paid, 0 AS settlement_pending
    FROM receipts
), lead_entries AS (
    SELECT day, business_unit, merchant, grade, rate_band, '—' AS sold_category, '—' AS sold_product,
           '确认新增企微' AS event_kind,
           CASE WHEN scheduled_on <= cutoff() THEN '已支付' ELSE '待支付' END AS finance_status,
           CASE WHEN finance_status = '已支付' THEN strftime(scheduled_on, '%Y-%m-%d') ELSE '—' END AS finance_paid_day,
           leads, lead_price, rate_rank, 0 AS sales_received, 0 AS sales_refund, 0 AS net_sales, 0 AS token_cost,
           leads * lead_price AS settlement_due,
           CASE WHEN finance_status = '已支付' THEN settlement_due ELSE 0 END AS settlement_paid,
           CASE WHEN finance_status = '待支付' THEN settlement_due ELSE 0 END AS settlement_pending
    FROM acquired
), entries AS (
    SELECT * FROM sales UNION ALL SELECT * FROM lead_entries
)
SELECT day::TIMESTAMP AS visit_date, strftime(day, '%Y-%m') AS finance_month, * EXCLUDE(day)
FROM entries
"""


def cent_share(amount, cumulative, total, weight='1'):
    """Allocate an amount across ordered partitions and reconcile to the cent."""
    return f"""(ROUND(({amount}) * ({cumulative}) / ({total}), 2)
        - ROUND(({amount}) * (({cumulative}) - ({weight})) / ({total}), 2))::DECIMAL(14,2)"""


def annual_daily(amount):
    return cent_share(amount, 'dayofyear(day)', 'year_days')


COST_ROWS = ', '.join(f"('{name}', {cost})" for name, cost in ANNUAL_PARTNER_COSTS.items())

FINANCE_PROFIT_SQL = f"""
WITH calendar AS (
    SELECT d::DATE AS day, date_diff('day', date_trunc('year', d), date_trunc('year', d) + INTERVAL 1 YEAR) AS year_days
    FROM {FINANCE_CALENDAR} AS days(d)
), allocation AS (
    SELECT merchant, business_unit, annual_cost,
           row_number() OVER (ORDER BY mid) AS total_rank,
           count(*) OVER () AS total_merchants,
           row_number() OVER (PARTITION BY business_unit ORDER BY mid) AS unit_rank,
           count(*) OVER (PARTITION BY business_unit) AS unit_merchants
    FROM merchants JOIN (VALUES {COST_ROWS}) costs(business_unit, annual_cost) USING (business_unit)
), day_costs AS (
    SELECT day, merchant, business_unit,
           {annual_daily(str(ANNUAL_PLATFORM_COST))} AS platform_overhead,
           {annual_daily('annual_cost')} AS sales_overhead,
           total_rank, total_merchants, unit_rank, unit_merchants
    FROM calendar CROSS JOIN allocation
), merchant_costs AS (
    SELECT day, merchant, business_unit,
           {cent_share('platform_overhead', 'total_rank', 'total_merchants')} AS platform_cost,
           {cent_share('sales_overhead', 'unit_rank', 'unit_merchants')} AS sales_people_cost
    FROM day_costs
), earned AS (
    SELECT visit_date::DATE AS day, merchant, business_unit, grade, sold_category, SUM(net_sales) AS external_sales,
           SUM(token_cost) AS tokens, SUM(settlement_due) AS internal_due
    FROM ({FINANCE_LEDGER_SQL}) GROUP BY 1, 2, 3, 4, 5
), grade_weights AS (
    SELECT day, merchant, business_unit, grade, internal_due,
           SUM(internal_due) OVER (PARTITION BY day, merchant) AS merchant_due,
           SUM(internal_due) OVER (PARTITION BY day, merchant ORDER BY grade ROWS UNBOUNDED PRECEDING) AS cumulative_due
    FROM earned WHERE sold_category = '—'
), grade_costs AS (
    SELECT day, merchant, business_unit, grade, internal_due,
           {cent_share('platform_cost', 'cumulative_due', 'merchant_due', 'internal_due')} AS platform_cost,
           {cent_share('sales_people_cost', 'cumulative_due', 'merchant_due', 'internal_due')} AS sales_people_cost
    FROM grade_weights JOIN merchant_costs USING (day, merchant, business_unit)
), sales_weights AS (
    SELECT day, merchant, business_unit, grade, sold_category, external_sales, tokens,
           SUM(external_sales) OVER (PARTITION BY day, merchant, grade) AS grade_sales,
           SUM(external_sales) OVER (
               PARTITION BY day, merchant, grade ORDER BY sold_category ROWS UNBOUNDED PRECEDING
           ) AS cumulative_sales
    FROM earned WHERE sold_category <> '—'
), amounts AS (
    SELECT day, merchant, business_unit, grade, sold_category, external_sales, tokens,
           {cent_share('internal_due', 'cumulative_sales', 'grade_sales', 'external_sales')} AS internal_cost,
           {cent_share('internal_due * .5', 'cumulative_sales', 'grade_sales', 'external_sales')} AS merchant_cost,
           {cent_share('platform_cost', 'cumulative_sales', 'grade_sales', 'external_sales')} AS platform_cost,
           {cent_share('sales_people_cost', 'cumulative_sales', 'grade_sales', 'external_sales')} AS sales_people_cost
    FROM sales_weights JOIN grade_costs USING (day, merchant, business_unit, grade)
), results AS (
    SELECT day, merchant, '{PLATFORM_ENTITY}' AS business_unit, grade, sold_category, '{PLATFORM_ENTITY}' AS entity,
           external_sales AS revenue, internal_cost, 0 AS merchant_cost,
           tokens AS token_cost, platform_cost, 0 AS sales_people_cost
    FROM amounts
    UNION ALL
    SELECT day, merchant, business_unit, grade, sold_category, business_unit, internal_cost, 0, merchant_cost,
           0, 0, sales_people_cost
    FROM amounts
    UNION ALL
    SELECT day, merchant, '汇总', grade, sold_category, '{COMPANY_ENTITY}', external_sales, 0, merchant_cost,
           tokens, platform_cost, sales_people_cost
    FROM amounts
)
SELECT day::TIMESTAMP AS visit_date, strftime(day, '%Y-%m-%d') AS finance_day,
       revenue - internal_cost - merchant_cost - token_cost - platform_cost - sales_people_cost AS net_profit,
       * EXCLUDE (day)
FROM results
"""

GRAIN_TEMPLATE = "{% set grain = filter_values('finance_grain', default='month', remove_filter=True)|first %}"
GRAIN_VALUE = "{% if grain == 'quarter' %}quarter{% elif grain == 'year' %}year{% else %}month{% endif %}"

# All external sales belong to the conversion platform. The platform view
# groups them under its own name and leaves partner lead settlement to the partner views.
PLATFORM_FILTER = "{% set platform_view = '书链客' in filter_values('business_unit', default='全部') %}"
FINANCE_LEDGER_VIEW_SQL = f"""
{GRAIN_TEMPLATE}
{PLATFORM_FILTER}
SELECT * {{% if platform_view %}} REPLACE ('{PLATFORM_ENTITY}' AS business_unit) {{% endif %}},
       '{GRAIN_VALUE}' AS finance_grain
FROM ({FINANCE_LEDGER_SQL})
{{% if platform_view %}} WHERE event_kind = '销售' {{% endif %}}
"""
FINANCE_PROFIT_VIEW_SQL = f"{GRAIN_TEMPLATE}\nSELECT *, '{GRAIN_VALUE}' AS finance_grain FROM ({FINANCE_PROFIT_SQL})"
