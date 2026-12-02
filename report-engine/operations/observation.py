"""Apply each visitor's observation deadline before aggregating report metrics."""

from demo_data import BOOK_JOURNEY_STAGES, LEAD_DAYS, RECEPTION_EXAMPLE, REFUND_POST_DAYS, book_journey_sql

OBSERVATION_COLUMN = 'observation_days'
OBSERVATION_DEFAULT = '0'
DAYS_TEMPLATE = "{% set days = filter_values('observation_days', default='0', remove_filter=True)|first|int %}"
DATA_THROUGH = "LEAST(cutoff(), timezone('Asia/Shanghai', CURRENT_TIMESTAMP)::DATE)"
LTV_FANS = 'ltv_fan_facts'
LTV_ORDERS = 'ltv_order_facts'
LTV_AGES = 'ltv_age_facts'
OVERVIEW_JOURNEY = 'overview_journey_facts'
OVERVIEW_FUNNEL = 'overview_journey_stages'
DEMO_TOKEN_SHARE = '0.02'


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

# The local fixture has no AI private-domain membership feed. Use a separate
# preview entry date linked to the confirmed WeCom addition, never reception mode.
OVERVIEW_JOURNEY_SQL = f"""
WITH private_entries AS (
    SELECT visitor_id, added_date::DATE + (hash(visitor_id || ':private-entry-delay') % 8)::INT AS joined_on
    FROM traffic_facts
    WHERE added = 1 AND draw(visitor_id, 'private-entry-preview') < .54
)
SELECT v.visit_date, v.scene, v.merchant, v.book, v.subject, v.grade, v.visits, v.added,
       COALESCE(e.joined_on BETWEEN v.added_date::DATE AND {observation_end('v.visit_date')}, FALSE)::INT
           AS private_entries
FROM ({VISIT_SQL}) AS v
LEFT JOIN private_entries e USING (visitor_id)
"""

BOOK_FUNNEL_STAGES = ', '.join(
    f"('{label}', {index + 1}, v.{field}, v.{BOOK_JOURNEY_STAGES[max(index - 1, 0)][0]})"
    for index, (field, label, _) in enumerate(BOOK_JOURNEY_STAGES)
)
OVERVIEW_FUNNEL_SQL = f"""
SELECT v.visit_date, v.scene, v.merchant, v.book, v.subject, v.grade, s.*
FROM ({book_journey_sql(observation_end('v.visit_date'))}) AS v
CROSS JOIN LATERAL (VALUES {BOOK_FUNNEL_STAGES}) AS s(stage, stage_rank, people, previous_people)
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

FAN_VALUE_SQL = f"""
WITH visitor_orders AS (
    SELECT visitor_id, COUNT(*) AS paid_orders, SUM(paid) AS paid,
           SUM(net_paid) AS net_paid, SUM(platform_share) AS platform_share
    FROM ({SETTLE_SQL}) AS orders
    GROUP BY visitor_id
)
SELECT v.visitor_id, v.visit_date, v.scene, v.merchant, v.book, v.subject, v.grade,
       {RECEPTION_EXAMPLE} AS reception_mode,
       COALESCE(o.paid_orders, 0) AS paid_orders,
       COALESCE(o.paid, 0) AS paid,
       COALESCE(o.net_paid, 0) AS net_paid,
       COALESCE(o.net_paid, 0) AS ai_revenue,
       COALESCE(o.net_paid, 0) * {DEMO_TOKEN_SHARE} AS ai_token_cost,
       COALESCE(o.platform_share, 0) AS platform_share
FROM nurture_facts v
LEFT JOIN visitor_orders o USING (visitor_id)
WHERE v.added_date::DATE <= {observation_end('v.visit_date')}
"""

RECEPTION_COHORT_SQL = f"""
WITH contacts AS (
    SELECT v.*, {observation_end('v.visit_date')} AS observed_through,
           {RECEPTION_EXAMPLE} AS reception_mode
    FROM nurture_facts v
), first_payments AS (
    SELECT o.visitor_id, MIN(o.pay_date::DATE) AS first_paid_date
    FROM order_facts o
    JOIN contacts c USING (visitor_id)
    WHERE o.pay_date::DATE BETWEEN c.added_date::DATE AND c.observed_through
    GROUP BY visitor_id
)
SELECT visit_date, scene, merchant, book, subject, grade, reception_mode,
       strftime(added_date, '%Y-%m-%d') AS cohort_day,
       date_diff('day', added_date::DATE, observed_through) AS observed_age,
       COALESCE(date_diff('day', added_date::DATE, first_paid_date), -1) AS first_purchase_age
FROM contacts
LEFT JOIN first_payments USING (visitor_id)
WHERE added_date::DATE <= observed_through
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
    LTV_ORDERS: LTV_ORDER_SQL,
    LTV_FANS: LTV_FAN_SQL,
    LTV_AGES: LTV_AGE_SQL,
}
OBSERVED_DATASETS = {
    name: f"{DAYS_TEMPLATE}\nSELECT *, {{{{ days }}}}::BIGINT AS {OBSERVATION_COLUMN} FROM ({sql}) AS observed_data"
    for name, sql in OBSERVED_SQL.items()
}
