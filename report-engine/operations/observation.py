"""Apply each visitor's observation deadline before aggregating report metrics."""

from jinja2 import Template

if __package__:
    from .demo_data import BOOK_JOURNEY_STAGES, LEAD_DAYS, REFUND_POST_DAYS
else:
    from demo_data import BOOK_JOURNEY_STAGES, LEAD_DAYS, REFUND_POST_DAYS

OBSERVATION_COLUMN = 'observation_days'
OBSERVATION_DEFAULT = '0'
DAYS_TEMPLATE = "{% set days = filter_values('observation_days', default='0', remove_filter=True)|first|int %}"
DATE_MODE_COLUMN = 'operations_date_mode'
DATE_MODE_TEMPLATE = "{% set outbound = filter_values('operations_date_mode', default='calendar', remove_filter=True)|first == 'outbound' %}"
DATA_THROUGH = "LEAST(cutoff(), timezone('Asia/Shanghai', CURRENT_TIMESTAMP)::DATE)"
LTV_FANS = 'ltv_fan_facts'
LTV_ORDERS = 'ltv_order_facts'
LTV_AGES = 'ltv_age_facts'
OVERVIEW_JOURNEY = 'overview_journey_facts'
OVERVIEW_FUNNEL = 'overview_journey_stages'
OVERVIEW_SALES = 'overview_sales_facts'
DEMO_TOKEN_SHARE = '0.02'

# The two views share the same chart schema and the native temporal filter.
OUTBOUND = "{% if outbound %}"
CALENDAR = "{% else %}"
END_MODE = "{% endif %}"


def overview_mode(outbound, calendar):
    return f"{OUTBOUND}\n{outbound}\n{CALENDAR}\n{calendar}\n{END_MODE}"


def describe_observed(sql):
    return Template(sql).render(filter_values=lambda _column, default, **_options: [default])


def observation_end(date):
    return f"""CASE WHEN {{{{ days }}}} > 0
        THEN {date}::DATE + LEAST({{{{ days }}}}, date_diff('day', {date}::DATE, {DATA_THROUGH}))::INT
        ELSE {DATA_THROUGH} END"""


VISIT_SQL = f"""
WITH observed AS (
    SELECT *, {observation_end('visit_date')} AS observed_through FROM traffic_facts
), classified AS (
    SELECT *,
           (visit_date::DATE + {LEAD_DAYS} <= observed_through)::INT AS observed_mature,
           COALESCE(added_date::DATE <= observed_through, FALSE)::INT AS observed_added
    FROM observed
)
SELECT * EXCLUDE (observed_through, observed_mature, observed_added) REPLACE (
    CASE WHEN observed_added = 1 THEN added_date END AS added_date,
    CASE WHEN eligible = 1 AND observed_mature = 0 AND observed_added = 0 THEN '观察中'
         ELSE outcome END AS outcome,
    observed_mature AS mature,
    eligible * observed_mature AS mature_eligible,
    observed_mature * reached AS reached,
    observed_mature * initiated AS initiated,
    observed_added AS added,
    observed_mature * observed_added AS mature_added,
    observed_mature * lost AS lost,
    observed_mature * pending_match AS pending_match,
    (eligible = 1 AND observed_mature = 0 AND observed_added = 0)::INT AS observing
)
FROM classified
WHERE visit_date::DATE <= observed_through
"""

def source_dimensions(alias):
    return ', '.join(f'{alias}.{name}' for name in ('scene', 'merchant', 'business_unit', 'book', 'subject', 'grade', 'lead_product'))


# The local fixture simulates private-domain entry separately from first reply.
PRIVATE_ENTRIES = """
WITH private_entries AS (
    SELECT visitor_id, added_date::DATE + (hash(visitor_id || ':private-entry-delay') % 8)::INT AS joined_on
    FROM traffic_facts
    WHERE added = 1 AND draw(visitor_id, 'private-entry-preview') < .54
)
"""
OVERVIEW_JOURNEY_SQL = PRIVATE_ENTRIES + overview_mode(f"""
SELECT s.shipped_on::TIMESTAMP AS visit_date, {source_dimensions('v')}, v.visits,
       progress.linked_additions::INT AS added, progress.linked_entries::INT AS private_entries,
       progress.linked_additions, progress.linked_entries
FROM traffic_facts v JOIN book_scan_shipments s USING (visitor_id)
LEFT JOIN private_entries e USING (visitor_id)
CROSS JOIN LATERAL (SELECT {observation_end('s.shipped_on')} AS observed_through) AS deadline
CROSS JOIN LATERAL (SELECT (v.added_date::DATE <= deadline.observed_through) IS TRUE AS linked_additions,
                           (e.joined_on <= deadline.observed_through) IS TRUE AS linked_entries) AS progress
WHERE s.scanned_on <= deadline.observed_through
""", f"""
SELECT a.day::TIMESTAMP AS visit_date, {source_dimensions('v')},
       a.visits, a.added, a.private_entries, a.linked_additions, a.linked_entries
FROM traffic_facts v LEFT JOIN private_entries e USING (visitor_id)
CROSS JOIN LATERAL (VALUES
    (v.visit_date::DATE, 1, 0, 0, (v.added_date::DATE = v.visit_date::DATE) IS TRUE, FALSE),
    (v.added_date::DATE, 0, 1, 0, FALSE, (e.joined_on = v.added_date::DATE) IS TRUE),
    (e.joined_on, 0, 0, 1, FALSE, FALSE)
) a(day, visits, added, private_entries, linked_additions, linked_entries)
WHERE a.day <= {DATA_THROUGH}
""")

# Only the original fan cohort can be traced back to an actual simulated shipment.
OVERVIEW_SALES_SQL = f"""
SELECT ({overview_mode('s.shipped_on', 'e.event_day')})::TIMESTAMP AS visit_date,
       e.fan_id, e.product, e.product_type, e.grade, e.merchant, v.business_unit, v.subject, v.lead_product, v.book,
       e.event, e.sale_channel, e.paid, e.rebate
FROM value_events e
JOIN traffic_facts v ON v.visitor_id = split_part(e.fan_id, ':value:', 1)
{OUTBOUND}
JOIN book_scan_shipments s ON s.visitor_id = v.visitor_id
{END_MODE}
WHERE e.event = 'pay' AND e.sku IS NOT NULL
{OUTBOUND}
  AND split_part(e.fan_id, ':value:', 2) = '0'
  AND e.event_day BETWEEN s.shipped_on AND {observation_end('s.shipped_on')}
{CALENDAR}
  AND e.event_day <= {DATA_THROUGH}
{END_MODE}
"""

BOOK_FUNNEL_SEED = ', '.join(f"('{label}', {'v.issued_copies' if field == 'issued_copies' else '0'})"
                             for field, label, _ in BOOK_JOURNEY_STAGES)
OVERVIEW_FUNNEL_SQL = f"""
SELECT v.visit_date, {source_dimensions('v')}, seed.stage, seed.people
FROM book_distribution_facts v
CROSS JOIN LATERAL (VALUES {BOOK_FUNNEL_SEED}) seed(stage, people)
UNION ALL
SELECT ({overview_mode('s.shipped_on', 'event.day')})::TIMESTAMP AS visit_date,
       {source_dimensions('v')}, event.stage, 1 AS people
FROM traffic_facts v JOIN book_scan_shipments s USING (visitor_id)
LEFT JOIN reception_facts r USING (visitor_id)
CROSS JOIN LATERAL (VALUES
    (s.scanned_on, '扫码量'), (r.added_on, '加企微量'),
    (CASE WHEN r.reception_mode = 'AI' THEN r.first_replied_on END, 'AI接待量')
) event(day, stage)
WHERE event.day <= {overview_mode(observation_end('s.shipped_on'), DATA_THROUGH)}
"""

FUNNEL_SQL = f"""
SELECT * FROM funnel_facts
WHERE visit_date::DATE + {LEAD_DAYS} <= {observation_end('visit_date')}
"""


def refund_as_of(deadline, order_prefix=''):
    return (f'CASE WHEN {order_prefix}pay_date::DATE + {REFUND_POST_DAYS} <= {deadline} '
            f'THEN {order_prefix}refund ELSE 0::DECIMAL(12,2) END')


def orders_sql(table, settlement=False, *, anchor='visit_date'):
    observed = f"""
    WITH observed AS (
        SELECT *, {observation_end(anchor)} AS observed_through FROM {table}
    ), refunds AS (
        SELECT * REPLACE (
            {refund_as_of('observed_through')} AS refund
        )
        FROM observed
        WHERE pay_date::DATE <= observed_through
    ), amounts AS (
        SELECT * REPLACE ((paid - refund)::DECIMAL(12,2) AS net_paid) FROM refunds
    )
    """
    if not settlement:
        return observed + 'SELECT * EXCLUDE (observed_through) FROM amounts'
    return observed + """
    , classified AS (
        SELECT * REPLACE (
            ROUND(net_paid * commission_rate, 2)::DECIMAL(12,2) AS platform_share,
            CASE WHEN net_paid = 0 THEN '全额退款'
                 WHEN cleared_date <= observed_through THEN '已结算'
                 WHEN bill_date <= observed_through THEN '待结算'
                 ELSE '待出账' END AS settlement_state
        )
        FROM amounts
    )
    SELECT * EXCLUDE (observed_through) REPLACE (
        (net_paid - platform_share)::DECIMAL(12,2) AS merchant_share,
        CASE WHEN settlement_state = '已结算' THEN platform_share ELSE 0 END AS settled_share,
        CASE WHEN settlement_state = '待结算' THEN platform_share ELSE 0 END AS pending_share,
        CASE WHEN settlement_state = '待出账' THEN platform_share ELSE 0 END AS unbilled_share,
        CASE WHEN bill_date <= observed_through AND net_paid > 0
             THEN strftime(period_start, '%Y%m%d') || '-M' || (mid + 1) ELSE '尚未出账' END AS bill_id
    )
    FROM classified
    """


NURTURE_SQL = f"""
WITH observed AS (
    SELECT *, {observation_end('visit_date')} AS observed_through FROM nurture_facts
), windows AS (
    SELECT *, (added_date::DATE + 7 <= observed_through)::INT AS observed7,
              (added_date::DATE + 30 <= observed_through)::INT AS observed30
    FROM observed
    WHERE added_date::DATE <= observed_through
)
SELECT * EXCLUDE (observed_through, observed7, observed30) REPLACE (
    observed7 AS mature7,
    observed30 AS mature30,
    first7 * observed7 AS first7,
    first30 * observed30 AS first30,
    repeat30 * observed30 AS repeat30,
    repeat_same30 * observed30 AS repeat_same30,
    repeat_cross30 * observed30 AS repeat_cross30,
    activated * (added_date::DATE + 1 <= observed_through)::INT AS activated
)
FROM windows
"""

SETTLE_SQL = orders_sql('settlement_facts', settlement=True)

LTV_PURCHASE_SQL = f"""
WITH purchases AS (
    SELECT *, ROW_NUMBER() OVER sequence AS purchase_number,
           SUM(platform_share) OVER sequence AS cumulative_platform_share
    FROM ({orders_sql('settlement_facts', settlement=True, anchor='added_date')}) AS ledger
    WHERE pay_date::DATE >= added_date::DATE
    WINDOW sequence AS (PARTITION BY visitor_id ORDER BY pay_date, order_id ROWS UNBOUNDED PRECEDING)
)
SELECT visitor_id, visit_date, scene, merchant, book, subject, grade,
       LEFT(SHA256(visitor_id), 16) AS fan_ref,
       strftime(pay_date, '%Y-%m-%d') AS pay_day_label,
       product AS purchased_product, purchase_number,
       CASE purchase_number WHEN 1 THEN '首次购买' WHEN 2 THEN '第二次购买'
            ELSE '第三次及以后' END AS purchase_stage,
       paid, refund, net_paid, platform_share, cumulative_platform_share
FROM purchases
"""
LTV_ORDER_SQL = f"SELECT * EXCLUDE (visitor_id) FROM ({LTV_PURCHASE_SQL}) AS purchases"

LTV_FAN_SQL = f"""
WITH purchase_totals AS (
    SELECT visitor_id, COUNT(*) AS purchase_count, COUNT(DISTINCT purchased_product) AS product_count,
           SUM(net_paid) AS net_paid, SUM(platform_share) AS platform_share
    FROM ({LTV_PURCHASE_SQL}) AS orders
    GROUP BY visitor_id
)
SELECT v.visit_date, v.scene, v.merchant, v.book, v.subject, v.grade,
       COALESCE(o.purchase_count, 0) AS purchase_count,
       COALESCE(o.product_count, 0) AS product_count,
       COALESCE(o.net_paid, 0) AS net_paid,
       COALESCE(o.platform_share, 0) AS platform_share
FROM nurture_facts v
LEFT JOIN purchase_totals o USING (visitor_id)
WHERE v.added_date::DATE <= {DATA_THROUGH}
"""

LTV_AGE_SQL = f"""
WITH checkpoints AS (
    SELECT v.visitor_id, v.visit_date, v.scene, v.merchant, v.book, v.subject, v.grade,
           milestone.ltv_age, v.added_date::DATE AS first_day,
           v.added_date::DATE + milestone.ltv_age AS checkpoint
    FROM nurture_facts v
    CROSS JOIN (VALUES (0), (1), (3), (7), (14), (30), (60), (90)) AS milestone(ltv_age)
    WHERE checkpoint <= {observation_end('v.added_date')}
), purchases AS (
    SELECT c.*, o.commission_rate,
           COALESCE(o.paid - ({refund_as_of('c.checkpoint', 'o.')}), 0) AS net_paid
    FROM checkpoints c
    LEFT JOIN settlement_facts o
      ON o.visitor_id = c.visitor_id AND o.pay_date::DATE BETWEEN c.first_day AND c.checkpoint
)
SELECT visit_date, scene, merchant, book, subject, grade, ltv_age,
       SUM(net_paid) AS net_paid,
       COALESCE(SUM(ROUND(net_paid * commission_rate, 2)), 0) AS platform_share
FROM purchases
GROUP BY visitor_id, visit_date, scene, merchant, book, subject, grade, ltv_age
"""

OUTBOUND_VALUE_SQL = f"""
WITH contacts AS (
    SELECT v.visitor_id, s.shipped_on::TIMESTAMP AS visit_date, {source_dimensions('v')}, r.reception_mode,
           {observation_end('s.shipped_on')} AS observed_through
    FROM nurture_facts v JOIN reception_facts r USING (visitor_id)
    JOIN book_scan_shipments s USING (visitor_id)
    WHERE r.added_on <= {observation_end('s.shipped_on')}
), visitor_orders AS (
    SELECT o.visitor_id, COUNT(*) AS paid_orders, COUNT(*) FILTER (WHERE o.order_index = 1) AS first_orders,
           SUM(o.paid) AS paid,
           SUM(o.paid - ({refund_as_of('c.observed_through', 'o.')})) AS net_paid,
           SUM(ROUND((o.paid - ({refund_as_of('c.observed_through', 'o.')})) * o.commission_rate, 2)) AS platform_share
    FROM settlement_facts o JOIN contacts c USING (visitor_id)
    WHERE o.pay_day <= c.observed_through
    GROUP BY o.visitor_id
)
SELECT c.visitor_id, c.visit_date, {source_dimensions('c')}, c.reception_mode, 1 AS fan_count,
       COALESCE(o.paid_orders, 0) AS paid_orders,
       COALESCE(o.first_orders, 0) AS first_orders,
       COALESCE(o.paid, 0) AS paid,
       COALESCE(o.net_paid, 0) AS net_paid,
       COALESCE(o.net_paid, 0) AS ai_revenue,
       COALESCE(o.net_paid, 0) * {DEMO_TOKEN_SHARE} AS ai_token_cost,
       COALESCE(o.platform_share, 0) AS platform_share
FROM contacts c LEFT JOIN visitor_orders o USING (visitor_id)
"""
CALENDAR_VALUE_SQL = f"""
WITH activity AS (
    SELECT v.visitor_id, r.added_on AS day, {source_dimensions('v')}, r.reception_mode,
           1 AS fan_count, 0 AS paid_orders, 0 AS first_orders, 0 AS paid, 0 AS net_paid, 0 AS platform_share
    FROM nurture_facts v JOIN reception_facts r USING (visitor_id)
    UNION ALL
    SELECT o.visitor_id, event.day, {source_dimensions('o')}, r.reception_mode,
           0, event.paid_orders, event.first_orders, event.paid, event.net_paid,
           ROUND(event.net_paid * o.commission_rate, 2)
    FROM settlement_facts o JOIN reception_facts r USING (visitor_id)
    CROSS JOIN LATERAL (VALUES (o.pay_day, 1, (o.order_index = 1)::INT, o.paid, o.paid),
        (o.pay_day + {REFUND_POST_DAYS}, 0, 0, 0, -NULLIF(o.refund, 0)))
        event(day, paid_orders, first_orders, paid, net_paid)
    WHERE event.net_paid IS NOT NULL
)
SELECT visitor_id, day::TIMESTAMP AS visit_date, scene, merchant, business_unit, book, subject, grade, lead_product,
       reception_mode, fan_count, paid_orders, first_orders, paid, net_paid, net_paid AS ai_revenue,
       net_paid * {DEMO_TOKEN_SHARE} AS ai_token_cost, platform_share
FROM activity WHERE day <= {DATA_THROUGH}
"""
FAN_VALUE_SQL = overview_mode(OUTBOUND_VALUE_SQL, CALENDAR_VALUE_SQL)

COHORT_COUNTS = {
    'cohort_fans': ('进粉人数', 'SUM(fan_count)'),
    'cohort_first': ('首购人数', 'COUNT(*) FILTER (WHERE purchase_seq = 1)'),
    'cohort_repeat': ('复购人数', 'COUNT(*) FILTER (WHERE purchase_seq = 2)'),
    'cohort_deals': ('成交笔数', 'COUNT(*) FILTER (WHERE purchase_seq > 0)'),
}

RECEPTION_COHORT_SQL = f"""
WITH contacts AS (
    SELECT v.* REPLACE (({overview_mode('s.shipped_on', 'r.added_on')})::TIMESTAMP AS visit_date),
           {overview_mode(observation_end('s.shipped_on'), DATA_THROUGH)} AS observed_through, r.reception_mode
    FROM nurture_facts v JOIN reception_facts r USING (visitor_id)
    {OUTBOUND}
    JOIN book_scan_shipments s USING (visitor_id)
    WHERE v.book <> '未知' AND v.grade <> '未知' AND v.subject <> '未知'
    {END_MODE}
), purchases AS (
    SELECT c.*, o.order_index AS purchase_seq,
           date_diff('day', c.added_date::DATE, o.pay_day) AS purchase_age
    FROM contacts c
    LEFT JOIN order_facts o ON o.visitor_id = c.visitor_id
         AND o.pay_day BETWEEN c.added_date::DATE AND c.observed_through
    WHERE c.added_date::DATE <= c.observed_through
)
-- Each contact contributes once, on their first payment or their single unpaid row.
-- Keep calendar cash flows separate so repeat orders never duplicate revenue.
SELECT visitor_id, visit_date, scene, merchant, business_unit, book, subject, grade, lead_product, reception_mode,
       strftime(added_date, '%Y-%m-%d') AS cohort_day,
       date_diff('day', added_date::DATE, observed_through) AS observed_age,
       COALESCE(MIN(purchase_age) OVER (PARTITION BY visitor_id), -1) AS first_purchase_age,
       COALESCE(purchase_age, -1) AS purchase_age, COALESCE(purchase_seq, 0) AS purchase_seq,
       (purchase_seq IS NULL OR purchase_seq = 1)::INT AS fan_count,
       0 AS paid_orders, 0 AS first_orders, 0 AS paid, 0 AS net_paid
FROM purchases
{{% if not outbound %}}
UNION ALL
SELECT visitor_id, visit_date, scene, merchant, business_unit, book, subject, grade, lead_product, reception_mode,
       strftime(visit_date, '%Y-%m-%d') AS cohort_day, 0 AS observed_age, -1 AS first_purchase_age, -1 AS purchase_age, -1 AS purchase_seq,
       fan_count, paid_orders, first_orders, paid, net_paid
FROM ({CALENDAR_VALUE_SQL}) AS daily_data
WHERE fan_count = 0
{END_MODE}
"""

# The fixture has no location field. These codes illustrate province mapping
# and are only used in charts visibly labeled as examples.
PROFILE_PROVINCES = (
    ('CN-GD', '广东'), ('CN-JS', '江苏'), ('CN-ZJ', '浙江'), ('CN-SD', '山东'),
    ('CN-HA', '河南'), ('CN-SC', '四川'), ('CN-HB', '湖北'), ('CN-HE', '河北'),
    ('CN-HN', '湖南'), ('CN-AH', '安徽'), ('CN-FJ', '福建'), ('CN-JX', '江西'),
    ('CN-BJ', '北京'), ('CN-SH', '上海'), ('CN-TJ', '天津'), ('CN-CQ', '重庆'),
    ('CN-LN', '辽宁'), ('CN-JL', '吉林'), ('CN-HL', '黑龙江'), ('CN-SX', '山西'),
    ('CN-SN', '陕西'), ('CN-GS', '甘肃'), ('CN-QH', '青海'), ('CN-NX', '宁夏'),
    ('CN-NM', '内蒙古'), ('CN-XJ', '新疆'), ('CN-XZ', '西藏'), ('CN-YN', '云南'),
    ('CN-GZ', '贵州'), ('CN-GX', '广西'), ('CN-HI', '海南'), ('CN-91', '香港'),
    ('CN-92', '澳门'), ('CN-71', '台湾'),
)
PROVINCE_ROWS = ', '.join(
    f"({index}, '{code}', '{name}')" for index, (code, name) in enumerate(PROFILE_PROVINCES)
)
PROFILE_SQL = f"""
SELECT n.visitor_id, n.visit_date, n.scene, n.merchant, n.book, n.subject, n.grade,
       g.grade_rank, t.eligibility, p.province_code, p.province
FROM nurture_facts n
JOIN traffic_facts t USING (visitor_id)
JOIN grade_filter_options g ON g.grade = n.grade
JOIN (VALUES {PROVINCE_ROWS}) AS p(province_rank, province_code, province)
    ON p.province_rank = floor(power((hash(n.visitor_id || ':province-example') % 10000) / 10000.0, 1.35)
                               * {len(PROFILE_PROVINCES)})::INT
WHERE n.added_date::DATE <= {observation_end('n.visit_date')}
"""

OBSERVED_SQL = {
    'traffic_facts': VISIT_SQL,
    'funnel_facts': FUNNEL_SQL,
    'order_facts': orders_sql('order_facts'),
    'settlement_facts': SETTLE_SQL,
    'nurture_facts': NURTURE_SQL,
    'fan_value_facts': FAN_VALUE_SQL,
    'reception_cohort_facts': RECEPTION_COHORT_SQL,
    'fan_profile_facts': PROFILE_SQL,
    OVERVIEW_JOURNEY: OVERVIEW_JOURNEY_SQL,
    OVERVIEW_FUNNEL: OVERVIEW_FUNNEL_SQL,
    OVERVIEW_SALES: OVERVIEW_SALES_SQL,
    LTV_ORDERS: LTV_ORDER_SQL,
    LTV_FANS: LTV_FAN_SQL,
    LTV_AGES: LTV_AGE_SQL,
}
OBSERVED_DATASETS = {
    name: (
        f"{DAYS_TEMPLATE}\n{DATE_MODE_TEMPLATE}\n"
        f"SELECT *, {{{{ days }}}}::BIGINT AS {OBSERVATION_COLUMN}, "
        f"'{OUTBOUND}outbound{CALENDAR}calendar{END_MODE}' AS {DATE_MODE_COLUMN} FROM ({sql}) AS observed_data"
        if name in {OVERVIEW_JOURNEY, OVERVIEW_FUNNEL, OVERVIEW_SALES, 'fan_value_facts', 'reception_cohort_facts'}
        else f"{DAYS_TEMPLATE}\nSELECT *, {{{{ days }}}}::BIGINT AS {OBSERVATION_COLUMN} FROM ({sql}) AS observed_data"
    )
    for name, sql in OBSERVED_SQL.items()
}
