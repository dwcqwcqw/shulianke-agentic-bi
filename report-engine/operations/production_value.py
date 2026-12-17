"""Deterministic demo journeys, order attribution and production-value metrics."""

from datetime import date
from decimal import Decimal


if __package__:
    from .row_access import normalize_row_scope, row_predicate
else:
    from row_access import normalize_row_scope, row_predicate


ACTIVITY = 'ai_value_activity'
VISUALS = 'ai_value_visual_metrics'
WECOM_FUNNEL = 'ai_value_wecom_funnel'
LIVE_FUNNEL = 'ai_value_live_funnel'
LIFECYCLE = 'ai_value_lifecycle'
PURCHASE_DELAYS = 'ai_value_purchase_delays'
PRODUCTS = 'ai_value_products'
GRADES = 'ai_value_grades'
SOURCES = 'ai_value_sources'
VALUE_DATE = 'NATIVE_FILTER-ops-value_date'

PRIMARY = ('一年级', '二年级', '三年级', '四年级', '五年级', '六年级')
JUNIOR = ('初一', '初二', '初三')
SENIOR = ('高中一年级', '高中二年级', '高中三年级')
# Titles, named instructors and list prices come from 转化产品汇总.xlsx.
# The last two columns are simulated rebate weights and WeCom trial prices.
CATALOG = (
    ('math-thinking', '圈圈老师系统思维课', '在线课程', '圈圈老师', PRIMARY, 599, 240, 6.90),
    ('math-book', '圈圈老师数学有阅读', '图书', '圈圈老师', PRIMARY, 89, 27, 0.90),
    ('math-calculation', '圈圈老师计算巧算课', '在线课程', '圈圈老师', PRIMARY, 299, 115, 2.90),
    ('mistake-app', '鲸宝AI错题攻略', '学习应用订阅', '—', PRIMARY + JUNIOR + SENIOR, 588, 160, 2.90),
    ('physics', '余老师魔法1+1物理课', '在线课程', '余老师', JUNIOR[1:], 1699, 600, 9.90),
    ('english', '阿胖老师五合一英语课', '在线课程', '阿胖老师', PRIMARY, 399, 155, 3.90),
    ('writing', '不倒翁三维写作课', '在线课程', '不倒翁老师', PRIMARY[2:] + JUNIOR + SENIOR, 399, 170, 2.90),
    ('reading', '不倒翁黄金圈阅读能力法则', '在线课程', '不倒翁老师', PRIMARY[2:] + JUNIOR + SENIOR, 399, 150, 2.90),
)
AGES = (0, 1, 3, 7, 14, 30, 45, 60, 90, 120, 180)
AGE_VALUES = ', '.join(f'({age})' for age in AGES)


def seed_fan_value_factors(con, totals, *, bawan):
    """Scale demo revenue at generation time. Never recalibrate a filtered report."""
    stages = ((PRIMARY, 3.0), (JUNIOR, 2.0), (SENIOR, 2.0), (('未知',), 2.5))
    grade_totals = {grade: (fans, float(revenue or 0)) for grade, fans, revenue in con.execute(totals).fetchall()}
    factors = []
    for grades, target in stages:
        active = {grade: grade_totals[grade] for grade in grades
                  if grade in grade_totals and grade_totals[grade][1] > 0}
        if not active:
            continue
        target *= 0.90 if bawan else 1
        # Keep a little of the original grade variation while matching the
        # stage's fan-weighted mean, including fans who never purchased.
        stage_rate = sum(amount for _, amount in active.values()) / sum(n for n, _ in active.values())
        for grade, (fans, amount) in active.items():
            factor = target * (0.9 * fans / amount + 0.1 / stage_rate)
            factors.append((grade, factor))
    con.execute("CREATE OR REPLACE TEMP TABLE fan_value_factors (grade VARCHAR PRIMARY KEY, factor DOUBLE)")
    con.executemany("INSERT INTO fan_value_factors VALUES (?, ?)", factors)


def seed_production_value(con, *, bawan=False):
    con.execute("""CREATE OR REPLACE TABLE value_catalog (
        sku VARCHAR, product VARCHAR, product_type VARCHAR, teacher VARCHAR,
        product_grades VARCHAR, grade VARCHAR, unit_price DECIMAL(12,2), unit_rebate DECIMAL(12,2),
        wecom_price DECIMAL(12,2)
    )""")
    con.executemany('INSERT INTO value_catalog VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        (sku, product, kind, teacher, '、'.join(grades), grade, price, rebate, wecom_price)
        for sku, product, kind, teacher, grades, price, rebate, wecom_price in CATALOG for grade in grades
    ])
    con.execute("""
        CREATE OR REPLACE TABLE value_fans AS
        WITH cohorts AS (
            SELECT r.visitor_id || ':value:' || lag.months AS fan_id,
                   (r.added_on - lag.months * INTERVAL '1 month')::DATE AS added_on, t.merchant,
                   COALESCE(t.lead_product, '未识别引流商品') AS lead_product,
                   CASE WHEN lag.months = 0 THEN t.grade
                        ELSE demo_grades.grade END AS grade
            FROM reception_facts r JOIN traffic_facts t USING (visitor_id)
            CROSS JOIN (VALUES (0), (2), (4), (6)) lag(months)
            JOIN grade_filter_options demo_grades ON demo_grades.grade_rank =
                4 + (hash(r.visitor_id, lag.months, 'value-grade') % 9)
            WHERE r.reception_mode = 'AI'
        ), actions AS (
            SELECT *, CASE WHEN draw(fan_id, 'delete') < .30
                           THEN added_on + (1 + hash(fan_id, 'delete-day') % 105)::INT END AS deleted_on,
                      CASE WHEN draw(fan_id, 'open') < .62
                           THEN added_on + (hash(fan_id, 'open-day') % 15)::INT END AS opened_on
            FROM cohorts
        )
        SELECT * REPLACE (CASE WHEN deleted_on IS NULL OR opened_on < deleted_on THEN opened_on END AS opened_on)
        FROM actions
    """)
    con.execute("""
        CREATE OR REPLACE TABLE value_touches AS
        WITH offers AS (
            SELECT f.*, c.* EXCLUDE (grade), f.fan_id || ':' || COALESCE(c.sku, '') AS offer_id,
                   CASE WHEN ? AND product_type = '在线课程' AND draw(offer_id, 'live-invite') < .46
                        THEN date_trunc('week', added_on + (3 + hash(offer_id, 'session-day') % 35)::INT)::DATE + 4
                   END AS session_candidate
            FROM value_fans f LEFT JOIN value_catalog c USING (grade)
        ), invited AS (
            SELECT * EXCLUDE (session_candidate),
                   CASE WHEN deleted_on IS NULL OR session_candidate - 1 < deleted_on THEN session_candidate END AS session_on,
                   CASE WHEN sku IS NOT NULL AND draw(offer_id, 'wecom-send') < .68 THEN
                       CASE WHEN session_on IS NOT NULL AND draw(offer_id, 'follow-up') < .68
                            THEN session_on + (1 + hash(offer_id, 'follow-up-day') % 8)::INT
                            ELSE added_on + (1 + hash(offer_id, 'send-day') % 28)::INT END
                   END AS send_candidate
            FROM offers
        ), engaged AS (
            SELECT * EXCLUDE (send_candidate),
                   CASE WHEN deleted_on IS NULL OR send_candidate < deleted_on THEN send_candidate END AS sent_on,
                   CASE WHEN draw(offer_id, 'wecom-click') < .43
                           THEN sent_on + (hash(offer_id, 'click-day') % 6)::INT END AS click_candidate,
                      session_on IS NOT NULL AND draw(offer_id, 'live-attend') < .59 AS attended
            FROM invited
        ), completed AS (
            SELECT * EXCLUDE (click_candidate),
                   CASE WHEN deleted_on IS NULL OR click_candidate < deleted_on THEN click_candidate END AS clicked_on,
                   attended AND draw(offer_id, 'finish') < .71 AS completed
            FROM engaged
        )
        SELECT *, CASE WHEN completed AND draw(offer_id, 'homework') < .49
                       THEN session_on + (1 + hash(offer_id, 'homework-day') % 4)::INT END AS homework_on
        FROM completed
    """, [not bawan])
    con.execute("""
        CREATE OR REPLACE TABLE value_orders AS
        WITH candidates AS (
            SELECT *, clicked_on + (hash(offer_id, 'wecom-pay-day') % 6)::INT AS candidate_day
            FROM value_touches
        ), first_attended_live AS (
            SELECT fan_id, MIN(session_on) AS paid_on
            FROM value_touches
            WHERE attended AND session_on <= cutoff()
            GROUP BY fan_id
        ), orders AS (
            SELECT fan_id, sku, offer_id, '企微' AS sale_channel, candidate_day AS paid_on, wecom_price AS unit_price, unit_rebate
            FROM candidates WHERE candidate_day <= cutoff() AND (deleted_on IS NULL OR candidate_day < deleted_on)
                AND draw(offer_id, 'wecom-pay') < .22
            UNION ALL
            SELECT fan_id, sku, offer_id, '直播', session_on, unit_price, unit_rebate
            FROM candidates WHERE session_on <= cutoff() AND attended
                AND draw(offer_id, 'live-pay') < CASE WHEN completed THEN .036 ELSE .012 END
            UNION ALL
            -- Demo add-on sales are attributed to a stream the fan actually attended.
            SELECT t.fan_id, t.sku, t.offer_id, '直播', live.paid_on, t.unit_price, t.unit_rebate
            FROM candidates t JOIN first_attended_live live USING (fan_id)
            WHERE t.product_type IN ('图书', '学习应用订阅')
                AND (t.deleted_on IS NULL OR t.deleted_on > live.paid_on)
                AND draw(t.offer_id, 'live-addon-pay') < CASE WHEN t.product_type = '图书' THEN .011 ELSE .006 END
        ), ranked AS (
            SELECT *, ROW_NUMBER() OVER (PARTITION BY fan_id ORDER BY paid_on, sku, sale_channel) AS purchase_number,
                      ROW_NUMBER() OVER (PARTITION BY fan_id, sku ORDER BY paid_on, sale_channel) AS sku_number
            FROM orders
        ), milestones AS (
            SELECT fan_id, purchase_number,
                   ROW_NUMBER() OVER (PARTITION BY fan_id ORDER BY purchase_number) AS distinct_number
            FROM ranked WHERE sku_number = 1
        )
        SELECT ranked.*, COALESCE(distinct_number, 0) AS distinct_number
        FROM ranked LEFT JOIN milestones USING (fan_id, purchase_number)
    """)
    seed_fan_value_factors(con, """
        SELECT f.grade, COUNT(DISTINCT f.fan_id), SUM(o.unit_rebate)
        FROM value_fans f LEFT JOIN value_orders o USING (fan_id) GROUP BY f.grade
    """, bawan=bawan)
    con.execute("""
        UPDATE value_catalog c SET unit_rebate = ROUND(c.unit_rebate * f.factor, 2)
        FROM fan_value_factors f WHERE f.grade = c.grade;
        UPDATE value_touches t SET unit_rebate = c.unit_rebate
        FROM value_catalog c WHERE c.sku = t.sku AND c.grade = t.grade;
        UPDATE value_orders o SET unit_rebate = t.unit_rebate
        FROM value_touches t WHERE t.offer_id = o.offer_id
    """)
    con.execute("""
        CREATE OR REPLACE TABLE value_events AS
        SELECT t.fan_id, t.grade, t.merchant, t.lead_product, t.added_on, t.sku, t.product, t.product_type,
               t.product_grades, t.teacher, t.unit_price, t.unit_rebate, e.event, e.event_day, e.observed_on,
               e.sale_channel, e.paid, e.rebate, e.first_order, e.second_product
        FROM value_touches t
        CROSS JOIN LATERAL (VALUES
            ('fan', t.added_on, t.added_on, '—', 0, 0, FALSE, FALSE),
            ('open', t.added_on, t.opened_on, '企微', 0, 0, FALSE, FALSE),
            ('delete', t.added_on, t.deleted_on, '企微', 0, 0, FALSE, FALSE),
            ('send', t.sent_on, t.sent_on, '企微', 0, 0, FALSE, FALSE),
            ('click', t.sent_on, t.clicked_on, '企微', 0, 0, FALSE, FALSE),
            ('invite', t.session_on, t.session_on, '直播', 0, 0, FALSE, FALSE),
            ('attend', t.session_on, CASE WHEN t.attended THEN t.session_on END, '直播', 0, 0, FALSE, FALSE),
            ('complete', t.session_on, CASE WHEN t.completed THEN t.session_on END, '直播', 0, 0, FALSE, FALSE),
            ('homework', t.session_on, t.homework_on, '直播', 0, 0, FALSE, FALSE)
        ) e(event, event_day, observed_on, sale_channel, paid, rebate, first_order, second_product)
        WHERE e.observed_on <= cutoff()
        UNION ALL
        SELECT t.fan_id, t.grade, t.merchant, t.lead_product, t.added_on, t.sku, t.product, t.product_type,
               t.product_grades, t.teacher, t.unit_price, t.unit_rebate,
               'pay', o.paid_on, o.paid_on, o.sale_channel, o.unit_price, o.unit_rebate,
               o.purchase_number = 1, o.distinct_number = 2
        FROM value_orders o JOIN value_touches t USING (offer_id)
        UNION ALL
        SELECT t.fan_id, t.grade, t.merchant, t.lead_product, t.added_on, t.sku, t.product, t.product_type,
               t.product_grades, t.teacher, t.unit_price, t.unit_rebate,
               'link_pay', t.sent_on, o.paid_on, '企微', 0, 0, FALSE, FALSE
        FROM value_orders o JOIN value_touches t USING (offer_id)
        WHERE o.sale_channel = '企微'
    """)
    con.execute("""
        CREATE OR REPLACE TABLE value_milestones AS
        SELECT fan_id, MAX(paid_on) FILTER (WHERE purchase_number = 1) AS first_paid_on,
               MAX(sku) FILTER (WHERE purchase_number = 1) AS first_sku,
               MAX(paid_on) FILTER (WHERE distinct_number = 2) AS second_product_on,
               MAX(sku) FILTER (WHERE distinct_number = 2) AS second_sku
        FROM value_orders GROUP BY fan_id
    """)


VALUE_TEMPLATE = """
{% set cohort = filter_values('operations_date_mode', default='calendar', remove_filter=True)|first == 'cohort' %}
{% set days = filter_values('observation_days', default='0', remove_filter=True)|first|int %}
{% set end = filter_values('value_end', default='0', remove_filter=True)|first|int %}
"""
CALENDAR_END = """{% if end %}LEAST(strptime('{{ end }}', '%Y%m%d')::DATE, cutoff()){% else %}cutoff(){% endif %}"""


def observed_end(cohort, days, calendar_end):
    if cohort:
        return 'cutoff()' if not days else f"LEAST(added_on + {days}, cutoff())"
    return calendar_end


def activity_sql(cohort, through, grain="month"):
    date_column = 'added_on' if cohort else 'event_day'
    return f"""
        SELECT *, {date_column}::TIMESTAMP AS visit_date, strftime({date_column}, '%Y-%m') AS value_month,
               CASE '{grain}' WHEN 'day' THEN strftime({date_column}, '%Y-%m-%d')
                    WHEN 'week' THEN strftime(date_trunc('week', {date_column}), '%Y-%m-%d') || ' 周'
                    ELSE strftime({date_column}, '%Y-%m') END AS income_period
        FROM value_events WHERE observed_on <= {through}
    """


def lifecycle_sql(through):
    return f"""
        WITH checkpoints AS (
            SELECT fan_id, merchant, lead_product, grade, product, added_on, added_on::TIMESTAMP AS visit_date, age,
                   added_on + age AS checkpoint, deleted_on,
                   CASE WHEN sku = first_sku THEN first_paid_on END AS first_paid_on,
                   CASE WHEN sku = second_sku THEN second_product_on END AS second_product_on
            FROM value_touches LEFT JOIN value_milestones USING (fan_id)
            CROSS JOIN (VALUES {AGE_VALUES}) ages(age)
            WHERE added_on + age <= {through}
        )
        SELECT * FROM checkpoints
    """


def purchase_delays_sql(date_column, through):
    return f"""
        SELECT fan_id, merchant, lead_product, grade, product, ({date_column})::TIMESTAMP AS visit_date,
               CASE WHEN first_order THEN '首购' ELSE '复购' END AS stage,
               date_diff('day', added_on, observed_on) AS purchase_days
        FROM value_events
        WHERE (first_order OR second_product) AND observed_on <= {through}
    """


JINJA_END = (
    "{% if cohort %}{% if days > 0 %}LEAST(added_on + LEAST({{ days }}, 36500), cutoff())"
    "{% else %}cutoff(){% endif %}{% else %}" + CALENDAR_END + "{% endif %}"
)
def native_sql(relation):
    return VALUE_TEMPLATE + """
        SELECT *, '{% if cohort %}cohort{% else %}calendar{% endif %}' AS operations_date_mode,
                  {{ days }}::BIGINT AS observation_days, {{ end }}::BIGINT AS value_end
        FROM (""" + relation + ') value_report'


VALUE_DATASETS = {
    ACTIVITY: native_sql("{% if cohort %}" + activity_sql(True, JINJA_END, "day") +
                         "{% else %}" + activity_sql(False, JINJA_END, "day") + "{% endif %}"),
    LIFECYCLE: native_sql(lifecycle_sql(JINJA_END)),
    PURCHASE_DELAYS: native_sql(purchase_delays_sql("{% if cohort %}added_on{% else %}event_day{% endif %}", JINJA_END)),
    SOURCES: 'SELECT DISTINCT merchant, lead_product FROM value_fans',
    PRODUCTS: 'SELECT DISTINCT product FROM value_catalog',
    GRADES: 'SELECT grade, grade_rank FROM grade_filter_options WHERE grade IN (SELECT grade FROM value_fans)',
}


def count(condition):
    return f'COUNT(DISTINCT fan_id) FILTER (WHERE {condition})'


def ratio(numerator, denominator):
    return f'({numerator})::DOUBLE / NULLIF(({denominator}), 0)'


def total(column, condition='TRUE'):
    return f'COALESCE(SUM({column}) FILTER (WHERE {condition}), 0)'


def activity_metrics():
    people = {
        'fans': ('新增 AI 企微人数', count("event = 'fan'")),
        'first_buyers': ('首购人数', count('first_order')),
        'repeat_buyers': ('复购人数', count('second_product')),
        'buyers': ('购买人数', count("event = 'pay'")),
        'deleted': ('删除人数', count("event = 'delete'")),
        'opened': ('开口人数', count("event = 'open'")),
        'sent': ('购买链接触达人数', count("event = 'send'")),
        'clicked': ('购买链接点击人数', count("event = 'click'")),
        'link_buyers': ('企微链接购买人数', count("event = 'link_pay'")),
        'wecom_buyers': ('企微成交人数', count("event = 'pay' AND sale_channel = '企微'")),
        'invited': ('直播邀请人数', count("event = 'invite'")),
        'attended': ('直播到课人数', count("event = 'attend'")),
        'completed': ('直播完课人数', count("event = 'complete'")),
        'homework': ('完课后交作业人数', count("event = 'homework'")),
        'live_buyers': ('直播成交人数', count("event = 'pay' AND sale_channel = '直播'")),
        'orders': ('成交笔数', "COUNT(*) FILTER (WHERE event = 'pay')"),
    }
    rates = {
        'first_rate': ('首购转化率', 'first_buyers', 'fans'),
        'delete_rate': ('删除率', 'deleted', 'fans'),
        'open_rate': ('开口率', 'opened', 'fans'),
        'click_rate': ('购买链接点击率', 'clicked', 'sent'),
        'wecom_rate': ('企微购买率', 'link_buyers', 'clicked'),
        'attendance_rate': ('直播到课率', 'attended', 'invited'),
        'completion_rate': ('直播完课率', 'completed', 'attended'),
        'homework_rate': ('完课作业提交率', 'homework', 'completed'),
    }
    money = {
        'gmv': ('成交金额（元）', total('paid')),
        'rebate_total': ('返点收入（元）', total('rebate')),
        'value_per_fan': ('单粉产值（元/人）', ratio(total('rebate'), people['fans'][1])),
        'wecom_gmv': ('企微成交金额（元）', total('paid', "sale_channel = '企微'")),
        'wecom_rebate': ('企微返点收入（元）', total('rebate', "sale_channel = '企微'")),
        'live_gmv': ('直播成交金额（元）', total('paid', "sale_channel = '直播'")),
        'live_rebate': ('直播返点收入（元）', total('rebate', "sale_channel = '直播'")),
        'list_price': ('日常价（元）', 'MAX(unit_price)'),
        'rebate_per_order': ('平均每笔返点（元）', "AVG(rebate) FILTER (WHERE event = 'pay')"),
    }
    return {
        **{key: (label, expr, ',d') for key, (label, expr) in people.items()},
        **{key: (label, ratio(people[a][1], people[b][1]), '.1%') for key, (label, a, b) in rates.items()},
        'live_rate': ('直播转化率', ratio(
            count("event = 'pay' AND sale_channel = '直播' AND product_type = '在线课程'"),
            people['attended'][1],
        ), '.1%'),
        **{key: (label, expr, ',.2f') for key, (label, expr) in money.items()},
    }


VALUE_METRICS = activity_metrics()
WECOM_SUMMARY = {
    'fans': ('新增 AI 企微', 'fans'),
    'first_buyers': ('首购人数', 'fans'),
    'repeat_buyers': ('复购人数', 'first_buyers'),
    'deleted': ('删除率', 'fans'),
    'opened': ('开口率', 'fans'),
    'clicked': ('链接点击率', 'sent'),
    'link_buyers': ('企微购买率', 'clicked'),
}
WECOM_RATE_LABELS = {'first_buyers': '首购率', 'repeat_buyers': '复购率'}
WECOM_CALCULATIONS = {
    label: {
        'rate': WECOM_RATE_LABELS.get(key, label),
        'numerator': VALUE_METRICS[key][0],
        'denominator': VALUE_METRICS[base][0],
    }
    for key, (label, base) in WECOM_SUMMARY.items() if key != base
}
VISUAL_GROUPS = {
    'wecom_summary': tuple(WECOM_SUMMARY),
    'live_rates': ('attendance_rate', 'completion_rate', 'homework_rate', 'live_rate'),
}
VISUAL_LABELS = {
    **{key: label for key, (label, _) in WECOM_SUMMARY.items()},
    'attendance_rate': '到课率', 'completion_rate': '完课率',
    'homework_rate': '完课作业提交率', 'live_rate': '成交转化率',
}


def visual_labels(group):
    return [VISUAL_LABELS[key] for key in VISUAL_GROUPS[group]]


visual_rows = ', '.join(
    f"('{group}', '{key}', '{label}')"
    for group, keys in VISUAL_GROUPS.items() for key, label in zip(keys, visual_labels(group))
)
VALUE_DATASETS[VISUALS] = f"""
    SELECT activity.*, chart_set, indicator_key, indicator
    FROM ({VALUE_DATASETS[ACTIVITY]}) AS activity
    CROSS JOIN (VALUES {visual_rows}) AS labels(chart_set, indicator_key, indicator)
"""


def indicator_value(expressions):
    return 'CASE MAX(indicator_key) ' + ' '.join(
        f"WHEN '{key}' THEN {expression}" for key, expression in expressions.items()
    ) + ' END'


VISUAL_COUNT = indicator_value({key: VALUE_METRICS[key][1] for key in WECOM_SUMMARY})
VISUAL_BASE = indicator_value({key: VALUE_METRICS[base][1] for key, (_, base) in WECOM_SUMMARY.items()})
VISUAL_RATE = indicator_value({
    **{key: ratio(VALUE_METRICS[key][1], VALUE_METRICS[base][1])
       for key, (_, base) in WECOM_SUMMARY.items()},
    **{key: VALUE_METRICS[key][1] for key in VISUAL_GROUPS['live_rates']},
})

WECOM_FUNNEL_METRICS = {
    'funnel_added': ('新增 AI 企微', 'COUNT(DISTINCT fan_id)', ',d'),
    'funnel_retained': ('留存企微', count('retained'), ',d'),
    'funnel_clicked': ('点击购买链接', count('retained AND clicked'), ',d'),
    'funnel_bought': ('企微购买', count('retained AND clicked AND bought'), ',d'),
}
WECOM_STAGES = [label for label, _, _ in WECOM_FUNNEL_METRICS.values()]


def wecom_funnel_sql(through):
    return f"""
        WITH observed AS (
            SELECT t.fan_id, merchant, lead_product, grade, product, added_on::TIMESTAMP AS visit_date,
                   deleted_on, clicked_on, o.paid_on, {through} AS observed_through
            FROM value_touches t
            LEFT JOIN value_orders o ON o.offer_id = t.offer_id AND o.sale_channel = '企微'
            WHERE added_on <= cutoff()
        )
        SELECT *, deleted_on IS NULL OR deleted_on > observed_through AS retained,
                  clicked_on <= observed_through AS clicked, paid_on <= observed_through AS bought
        FROM observed
    """


LIVE_FUNNEL_METRICS = {
    'funnel_invited': ('受邀', 'COUNT(DISTINCT fan_id)', ',d'),
    'funnel_attended': ('到课', count('attended'), ',d'),
    'funnel_completed': ('完课', count('attended AND completed'), ',d'),
    'funnel_homework': ('提交作业', count('attended AND completed AND homework'), ',d'),
    'funnel_purchased': ('成交', count('attended AND completed AND homework AND purchased'), ',d'),
}
LIVE_STAGES = [label for label, _, _ in LIVE_FUNNEL_METRICS.values()]
LIVE_FUNNEL_NOTE = (
    '各层按同一场课程逐步筛选，再按人去重。成交统计已交作业且在同场直播成交的用户。'
    '下单可能早于交作业。转化率＝本步人数 ÷ 上一步人数。流失人数＝上一步人数 − 本步人数。'
)


def live_funnel_sql(date_column, through):
    return f"""
        WITH observed AS (
            SELECT t.fan_id, merchant, lead_product, grade, product, ({date_column})::TIMESTAMP AS visit_date,
                   session_on, attended, completed, homework_on, o.paid_on, {through} AS observed_through
            FROM value_touches t
            LEFT JOIN value_orders o ON o.offer_id = t.offer_id AND o.sale_channel = '直播'
            WHERE t.session_on <= cutoff()
        )
        SELECT *, homework_on <= observed_through AS homework, paid_on <= observed_through AS purchased
        FROM observed WHERE session_on <= observed_through
    """


def funnel_dataset(relation, metrics):
    stages = ', '.join(f"('{key}', '{label}')" for key, (label, _, _) in metrics.items())
    return f"""
        SELECT visitors.*, indicator_key, indicator
        FROM ({native_sql(relation)}) AS visitors
        CROSS JOIN (VALUES {stages}) AS steps(indicator_key, indicator)
    """


def funnel_value(metrics):
    return 'CASE MAX(indicator_key) ' + ' '.join(
        f"WHEN '{key}' THEN {expression}" for key, (_, expression, _) in metrics.items()
    ) + ' END'


VALUE_DATASETS[WECOM_FUNNEL] = funnel_dataset(wecom_funnel_sql(JINJA_END), WECOM_FUNNEL_METRICS)
VALUE_DATASETS[LIVE_FUNNEL] = funnel_dataset(
    live_funnel_sql("{% if cohort %}added_on{% else %}session_on{% endif %}", JINJA_END), LIVE_FUNNEL_METRICS,
)
WECOM_FUNNEL_VALUE = funnel_value(WECOM_FUNNEL_METRICS)
LIVE_FUNNEL_VALUE = funnel_value(LIVE_FUNNEL_METRICS)

LIFE_METRICS = {
    'observed_fans': ('已达到该天数的人数', 'COUNT(DISTINCT fan_id)', ',d'),
    'retention': ('企微留存率', ratio(count('deleted_on IS NULL OR deleted_on > checkpoint'), 'COUNT(DISTINCT fan_id)'), '.1%'),
    'first_curve': ('累计首购率', ratio(count('first_paid_on <= checkpoint'), 'COUNT(DISTINCT fan_id)'), '.1%'),
    'repeat_curve': ('累计复购率', ratio(count('second_product_on <= checkpoint'), 'COUNT(DISTINCT fan_id)'), '.1%'),
}

SUMMARY_COLUMNS = ('fans', 'first_buyers', 'first_rate', 'repeat_buyers', 'gmv', 'rebate_total', 'value_per_fan')
WECOM_COLUMNS = ('fans', 'deleted', 'delete_rate', 'opened', 'open_rate', 'sent', 'clicked', 'click_rate',
                 'link_buyers', 'wecom_rate', 'wecom_buyers', 'wecom_gmv', 'wecom_rebate')
LIVE_COLUMNS = ('invited', 'attended', 'attendance_rate', 'completed', 'completion_rate', 'homework',
                'homework_rate', 'live_buyers', 'live_rate', 'live_gmv', 'live_rebate')
PRODUCT_COLUMNS = ('list_price', 'rebate_per_order', 'buyers', 'first_buyers', 'orders', 'gmv', 'rebate_total',
                   'wecom_gmv', 'live_gmv')
SOURCE_COLUMNS = ('fans', 'value_per_fan', 'rebate_total', 'wecom_rebate', 'live_rebate',
                  'buyers', 'wecom_buyers', 'live_buyers', 'gmv', 'wecom_gmv', 'live_gmv')
MONTH_COLUMNS = ('fans', 'first_buyers', 'first_rate', 'repeat_buyers', 'gmv', 'rebate_total', 'value_per_fan')


def query_value_report(con, merchants, *, mode, start=None, end=None, days=0, grade='', product='',
                       lead_product='', row_products=None, grain='auto'):
    """Run the same report aggregates for the authorized portal view."""
    if (not isinstance(mode, str) or mode not in {'calendar', 'cohort'} or type(days) is not int
            or not 0 <= days <= 36500 or not isinstance(grade, str) or not isinstance(product, str)
            or not isinstance(lead_product, str)):
        raise ValueError('Invalid date mode or observation window')
    start = date.fromisoformat(start) if start else None
    end = date.fromisoformat(end) if end else None
    if start and end and start > end:
        raise ValueError('Invalid date range')
    cohort = mode == 'cohort'
    through = observed_end(cohort, days, 'LEAST(?::DATE, cutoff())' if end else 'cutoff()')
    prefix_params = [end] if end and not cohort else []
    product_sql, product_params = row_predicate(normalize_row_scope(row_products, merchants), 'product')
    predicate = f"""
        merchant = ANY(?) AND (?::DATE IS NULL OR visit_date::DATE >= ?::DATE)
        AND (?::DATE IS NULL OR visit_date::DATE <= ?::DATE)
        AND (? = '' OR grade = ?) AND (? = '' OR product = ?)
        AND (? = '' OR lead_product = ?) AND {product_sql}
    """
    params = [merchants, start, start, end, end, grade, grade, product, product, lead_product, lead_product, *product_params]

    def read(sql, arguments=()):
        cursor = con.execute(sql, list(arguments))
        keys = [name for name, *_ in cursor.description]
        return [{key: float(value) if isinstance(value, Decimal) else value
                 for key, value in zip(keys, row)} for row in cursor.fetchall()]

    def aggregate(relation, metrics, columns, groups=(), extra='', order=''):
        selected = [*groups, *(f'{metrics[key][1]} AS {key}' for key in columns)]
        return read(f"""
            SELECT {', '.join(selected)} FROM ({relation})
            WHERE {predicate} {extra}
            {('GROUP BY ' + ', '.join(groups)) if groups else ''}
            {('ORDER BY ' + order) if order else ''}
        """, [*prefix_params, *params])

    measure = lambda columns, **options: aggregate(activity, VALUE_METRICS, columns, **options)
    coverage = con.execute('SELECT MIN(added_on), cutoff() FROM value_fans').fetchone()
    span = ((end or coverage[1]) - (start or coverage[0])).days + 1
    automatic = 'day' if span <= 31 else 'week' if span <= 120 else 'month'
    if grain == 'auto':
        grain = automatic
    if grain not in ('day', 'week', 'month'):
        raise ValueError('Invalid income grain')
    activity = activity_sql(cohort, through, grain)
    available = f"FROM value_touches WHERE merchant = ANY(?) AND {product_sql}"
    available_args = [merchants, *product_params]
    grades = read(f'''
        SELECT grade FROM ({VALUE_DATASETS[GRADES]})
        WHERE grade IN (SELECT grade {available}) ORDER BY grade_rank
    ''', available_args)
    products = read(f"SELECT DISTINCT product {available} AND product IS NOT NULL ORDER BY product", available_args)
    leads = [row['lead_product'] for row in read(
        f"SELECT DISTINCT lead_product {available} ORDER BY lead_product", available_args)]
    if (lead_product and lead_product not in leads or
            grade and grade not in {row['grade'] for row in grades} or
            product and product not in {row['product'] for row in products}):
        raise ValueError('Unknown grade or product')
    # Period controls only switch the selected plot. Aggregate the ratio over
    # each period in SQL so daily averages never receive equal weights.
    periods = {
        interval: aggregate(activity_sql(cohort, through, interval), VALUE_METRICS,
                            ('rebate_total', 'value_per_fan'), groups=('income_period',), order='income_period')
        for interval in ('day', 'week', 'month')
    }
    return {
        'periods': periods, 'automaticPeriod': automatic,
        'labels': {key: [label, fmt] for key, (label, _, fmt) in (VALUE_METRICS | LIFE_METRICS).items()},
        'wecomCalculations': WECOM_CALCULATIONS,
        'columns': {
            'sources': SOURCE_COLUMNS,
            'summary': SUMMARY_COLUMNS, 'wecom': WECOM_COLUMNS, 'live': LIVE_COLUMNS,
            'liveProducts': LIVE_COLUMNS, 'productsSold': PRODUCT_COLUMNS,
            'months': MONTH_COLUMNS, 'lifecycle': tuple(LIFE_METRICS),
        },
        'coverage': [day.isoformat() for day in coverage],
        'grades': [row['grade'] for row in grades],
        'leadProducts': leads,
        'sources': measure(SOURCE_COLUMNS, groups=('merchant', 'lead_product'),
                           order='rebate_total DESC, merchant, lead_product'),
        'products': [row['product'] for row in products],
        'summary': measure(SUMMARY_COLUMNS)[0],
        'wecom': measure(WECOM_COLUMNS)[0],
        'live': measure(LIVE_COLUMNS)[0],
        'wecomFunnel': aggregate(wecom_funnel_sql(through), WECOM_FUNNEL_METRICS, tuple(WECOM_FUNNEL_METRICS))[0],
        'liveFunnel': aggregate(live_funnel_sql('added_on' if cohort else 'session_on', through),
                                LIVE_FUNNEL_METRICS, tuple(LIVE_FUNNEL_METRICS))[0],
        'liveProducts': measure(LIVE_COLUMNS, groups=('teacher', 'product'),
                                extra="AND sale_channel = '直播' AND product_type = '在线课程'",
                                order='live_gmv DESC, product'),
        'productsSold': measure(PRODUCT_COLUMNS, groups=('product_type', 'product', 'teacher', 'product_grades'),
                                extra="AND sku IS NOT NULL", order='gmv DESC, product'),
        'incomeGrain': grain,
        'income': periods[grain],
        'months': measure(MONTH_COLUMNS, groups=('value_month',), order='value_month'),
        'lifecycle': aggregate(lifecycle_sql(through), LIFE_METRICS, tuple(LIFE_METRICS), ('age',), order='age'),
        'purchaseDelays': read(f"""
            SELECT stage, COUNT(*) AS people, MIN(purchase_days) AS minimum,
                   QUANTILE_CONT(purchase_days, .25) AS lower_quartile,
                   MEDIAN(purchase_days) AS median,
                   QUANTILE_CONT(purchase_days, .75) AS upper_quartile, MAX(purchase_days) AS maximum
            FROM ({purchase_delays_sql("added_on" if cohort else "event_day", through)})
            WHERE {predicate} GROUP BY stage ORDER BY CASE WHEN stage = '首购' THEN 0 ELSE 1 END
        """, [*prefix_params, *params]),
    }
