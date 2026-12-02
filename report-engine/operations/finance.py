"""Synthetic sales, lead settlement and consolidated profit on a calendar basis."""

from demo_data import REFUND_POST_DAYS, START
from observation import DEMO_TOKEN_SHARE

FINANCE_LEDGER = 'finance_ledger_facts'
FINANCE_PROFIT = 'finance_profit_facts'
FINANCE_COMMERCE = 'finance_merchant_options'
FINANCE_UNITS = 'finance_business_unit_options'
FINANCE_RATES = 'finance_grade_rates'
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
FINANCE_RATES_SQL = f"SELECT * FROM (VALUES {RATE_BANDS}) AS rates(rate_rank, rate_band, lead_price)"
FINANCE_COMMERCE_SQL = "SELECT DISTINCT business_unit, merchant FROM merchants"
FINANCE_UNITS_SQL = f"SELECT DISTINCT business_unit FROM ({FINANCE_COMMERCE_SQL}) UNION ALL SELECT '全部'"

FINANCE_LEDGER_SQL = f"""
WITH orders AS (
    SELECT o.*,
           CASE WHEN draw(order_id, 'finance-product') < .25 THEN '图书'
                WHEN draw(order_id, 'finance-product') < .45 THEN '学习 App 订阅'
                ELSE '在线课程' END AS sold_category,
           CASE sold_category WHEN '图书' THEN
                    CASE WHEN draw(order_id, 'finance-book') < .5 THEN '学科同步练习册' ELSE '阶段提升训练册' END
                WHEN '学习 App 订阅' THEN
                    CASE WHEN draw(order_id, 'finance-app') < .5 THEN '词汇学习月订阅' ELSE '智能练习季订阅' END
                ELSE product END AS sold_product
    FROM order_facts o
), sales AS (
    SELECT e.event_day AS day, business_unit, merchant, grade,
           sold_category, sold_product, e.event_kind,
           'F-' || LEFT(SHA256(order_id), 12) AS order_ref,
           NULL::VARCHAR AS rate_band, NULL::DECIMAL(12,2) AS lead_price,
           NULL::VARCHAR AS finance_status, NULL::DATE AS paid_on,
           0 AS leads, 0 AS unpriced_leads,
           GREATEST(cash_delta, 0) AS sales_received, -LEAST(cash_delta, 0) AS sales_refund,
           cash_delta AS net_sales,
           CASE WHEN sold_category <> '图书' THEN cash_delta * {DEMO_TOKEN_SHARE} ELSE 0 END AS token_cost,
           0 AS settlement_due, 0 AS settlement_paid, 0 AS settlement_pending
    FROM orders
    CROSS JOIN LATERAL (VALUES
        (pay_day, '销售收款', paid),
        (pay_day + {REFUND_POST_DAYS}, '退款', -NULLIF(refund, 0))
    ) e(event_day, event_kind, cash_delta)
    WHERE e.cash_delta IS NOT NULL AND e.event_day <= cutoff()
), qualified AS (
    SELECT t.added_date::DATE AS day, t.business_unit, t.merchant, t.grade,
           COALESCE(r.rate_band, '待定价') AS rate_band, r.lead_price,
           last_day(t.added_date) + 11 AS scheduled_on
    FROM traffic_facts t LEFT JOIN (VALUES {GRADE_VALUES}) r(grade, rate_band, lead_price) USING (grade)
    WHERE t.added = 1 AND t.added_date::DATE <= cutoff()
), leads AS (
    SELECT day, business_unit, merchant, grade, NULL AS sold_category, NULL AS sold_product,
           '确认新增企微' AS event_kind, NULL AS order_ref, rate_band, lead_price,
           CASE WHEN lead_price IS NULL THEN '待定价'
                WHEN scheduled_on <= cutoff() THEN '已支付' ELSE '待支付' END AS finance_status,
           CASE WHEN finance_status = '已支付' THEN scheduled_on END AS paid_on,
           1 AS leads, (lead_price IS NULL)::INT AS unpriced_leads,
           0 AS sales_received, 0 AS sales_refund, 0 AS net_sales, 0 AS token_cost,
           COALESCE(lead_price, 0) AS settlement_due,
           CASE WHEN finance_status = '已支付' THEN lead_price ELSE 0 END AS settlement_paid,
           CASE WHEN finance_status = '待支付' THEN lead_price ELSE 0 END AS settlement_pending
    FROM qualified
), entries AS (
    SELECT * FROM sales UNION ALL SELECT * FROM leads
)
SELECT day::TIMESTAMP AS visit_date, strftime(day, '%Y-%m-%d') AS finance_posting_day,
       strftime(day, '%Y-%m') AS finance_month, * EXCLUDE(day)
FROM entries
"""


def annual_daily(amount):
    """Spread the annual plan over calendar days with exact cent reconciliation."""
    return f"""(ROUND(({amount}) * dayofyear(day) / year_days, 2)
        - ROUND(({amount}) * (dayofyear(day) - 1) / year_days, 2))::DECIMAL(14,2)"""


COST_ROWS = ', '.join(f"('{name}', {cost})" for name, cost in ANNUAL_PARTNER_COSTS.items())

FINANCE_PROFIT_SQL = f"""
WITH calendar AS (
    SELECT d::DATE AS day, date_diff('day', date_trunc('year', d), date_trunc('year', d) + INTERVAL 1 YEAR) AS year_days
    FROM generate_series(DATE '{START}', cutoff(), INTERVAL 1 DAY) days(d)
), entity_costs AS (
    SELECT day, division, {annual_daily('annual_cost')} AS sales_people_cost
    FROM calendar CROSS JOIN (VALUES {COST_ROWS}) costs(division, annual_cost)
), earning AS (
    SELECT visit_date::DATE AS day, business_unit, SUM(net_sales) AS external_sales,
           SUM(token_cost) AS tokens, SUM(settlement_due) AS internal_due
    FROM ({FINANCE_LEDGER_SQL})
    GROUP BY 1, 2
), daily AS (
    SELECT day, SUM(external_sales) AS external_sales, SUM(tokens) AS tokens, SUM(internal_due) AS internal_due
    FROM earning GROUP BY day
), platform_rows AS (
    SELECT day, '{PLATFORM_ENTITY}' AS entity, COALESCE(external_sales, 0) AS revenue,
           COALESCE(internal_due, 0) AS internal_cost, 0 AS merchant_cost,
           COALESCE(tokens, 0) AS token_cost,
           {annual_daily(str(ANNUAL_PLATFORM_COST))} AS platform_cost,
           0 AS sales_people_cost
    FROM calendar LEFT JOIN daily USING (day)
), partner_rows AS (
    SELECT c.day, division AS entity, COALESCE(internal_due, 0) AS revenue,
           0 AS internal_cost, COALESCE(internal_due, 0) * .5 AS merchant_cost, 0 AS token_cost,
           0 AS platform_cost, sales_people_cost
    FROM entity_costs c LEFT JOIN earning e ON c.day = e.day AND c.division = e.business_unit
), company_rows AS (
    SELECT day, '{COMPANY_ENTITY}' AS entity, p.revenue, 0 AS internal_cost, p.internal_cost * .5 AS merchant_cost,
           p.token_cost, p.platform_cost, partners.sales_people_cost
    FROM platform_rows p JOIN (
        SELECT day, SUM(sales_people_cost) AS sales_people_cost
        FROM partner_rows GROUP BY day
    ) partners USING (day)
), results AS (
    SELECT * FROM platform_rows UNION ALL SELECT * FROM partner_rows UNION ALL SELECT * FROM company_rows
)
SELECT day::TIMESTAMP AS visit_date, strftime(day, '%Y-%m') AS finance_month,
       year(day)::VARCHAR || ' Q' || quarter(day)::VARCHAR AS finance_quarter,
       year(day)::VARCHAR AS finance_year,
       revenue - internal_cost - merchant_cost - token_cost - platform_cost - sales_people_cost AS net_profit,
       * EXCLUDE (day)
FROM results
"""
