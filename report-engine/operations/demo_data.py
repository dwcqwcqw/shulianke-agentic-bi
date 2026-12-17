"""Build the synthetic event and financial facts used by the operations prototype."""

from pathlib import Path

import duckdb

if __package__:
    from .production_value import seed_fan_value_factors, seed_production_value
else:
    from production_value import seed_fan_value_factors, seed_production_value

ROOT = Path(__file__).resolve().parent
DATABASE = ROOT / 'operations.duckdb'
BAWAN_DATABASE = ROOT / 'bawan.duckdb'
BAWAN_NAME = '八腕智能（模拟数据）'
START = '2025-01-01'
CUTOFF = '2026-11-25'
LEAD_DAYS = 2
REFUND_POST_DAYS = 2

SCENES = (
    ('图书扫码', 230, .83, .60, .52, .61),
    ('配套资源页', 175, .90, .91, .60, .74),
    ('平台内容页', 145, .54, .81, .39, .70),
    ('活动落地页', 105, .46, .92, .73, .77),
    ('直播互动', 74, .76, .77, .65, .49),
    ('客服咨询', 55, .87, .87, .83, .78),
)
MERCHANTS = (
    ('晨阅教育', .20, '书链'), ('知源课堂', .24, '书链'), ('橙光教辅', .18, '书链'),
    ('青杉学习', .22, '书链通'), ('海星成长', .16, '书链通'),
)
GRADES = (
    '幼儿小班', '幼儿中班', '幼儿大班',
    '一年级', '二年级', '三年级', '四年级', '五年级', '六年级',
    '初一', '初二', '初三',
    '高中一年级', '高中二年级', '高中三年级', '未知',
)
BOOKS = (
    ('小学语文同步阅读', '语文', '三年级'),
    ('阅读理解进阶', '语文', '五年级'),
    ('数学思维训练', '数学', '四年级'),
    ('初中数学基础练习', '数学', '初一'),
    ('英语自然拼读', '英语', '二年级'),
    ('初中英语听说训练', '英语', '初二'),
    ('趣味科学实验', '科学', '六年级'),
    ('未知', '未知', '未知'),
)
SENIOR_BOOKS = (
    ('高中数学必修一', '数学', '高中一年级'),
    ('高中英语阅读', '英语', '高中二年级'),
    ('高考语文总复习', '语文', '高中三年级'),
)
# Simulated catalogs. A product can be carried by both divisions.
DIVISION_BOOKS = {'书链': (0, 1, 2, 4, 6), '书链通': (2, 3, 5, 6)}

# Merchant-specific example titles use the same subject/grade as their source book.
LEAD_PRODUCTS = {
    '晨阅教育': (
        (0, '晨阅·三年级语文同步阅读'), (1, '晨阅·五年级阅读理解提分练'),
        (2, '晨阅·四年级数学思维拓展'), (4, '晨阅·二年级英语自然拼读入门'),
        (6, '晨阅·六年级科学实验手册'),
    ),
    '知源课堂': (
        (0, '知源·三年级语文课内外阅读'), (1, '知源·五年级阅读专项突破'),
        (2, '知源·四年级数学应用题训练'), (4, '知源·二年级英语字母与拼读'),
        (6, '知源·六年级科学探究练习册'),
    ),
    '橙光教辅': (
        (0, '橙光·三年级语文每日一读'), (1, '橙光·五年级阅读理解进阶'),
        (2, '橙光·四年级数学思维周周练'), (4, '橙光·二年级英语拼读小书'),
        (6, '橙光·六年级科学实验与复习'),
    ),
    '青杉学习': (
        (2, '青杉·四年级数学思维挑战'), (3, '青杉·初一数学同步精练'),
        (3, '青杉·初一数学易错题过关'), (5, '青杉·初二英语听说专项训练'),
        (6, '青杉·六年级科学实验图解'),
    ),
    '海星成长': (
        (2, '海星·四年级数学应用题进阶'), (2, '海星·四年级数学思维闯关'),
        (3, '海星·初一数学基础过关'), (5, '海星·初二英语听说周周练'),
        (6, '海星·六年级科学探究与复习'),
    ),
}

BOOK_JOURNEY_STAGES = (
    ('issued_copies', '图书发行量', '册'),
    ('first_scans', '扫码量', '次'),
    ('wecom_adds', '加企微量', '人'),
    ('ai_receptions', 'AI接待量', '人'),
)
# Keep the same synthetic reception assignment used by the dashboard.
RECEPTION_EXAMPLE = "CASE WHEN hash(v.visitor_id || ':reception-example') % 10 < 7 THEN 'AI' ELSE '人工' END"


def book_journey_sql(observation_end):
    return f"""
    WITH scans AS (
        SELECT v.*, r.reception_mode, r.first_replied_on, {observation_end} AS observed_through
        FROM traffic_facts v
        LEFT JOIN reception_facts r USING (visitor_id)
        WHERE v.scene = '图书扫码' AND v.book <> '未知'
    ), counted AS (
        SELECT visit_date, merchant, book, lead_product, COUNT(*) AS first_scans,
               COUNT(*) FILTER (WHERE added_date::DATE <= observed_through) AS wecom_adds,
               COUNT(*) FILTER (WHERE reception_mode = 'AI' AND first_replied_on <= observed_through
               ) AS ai_receptions
        FROM scans v
        GROUP BY visit_date, merchant, book, lead_product
    )
    SELECT d.*, COALESCE(c.first_scans, 0) AS first_scans,
           COALESCE(c.wecom_adds, 0) AS wecom_adds, COALESCE(c.ai_receptions, 0) AS ai_receptions
    FROM book_distribution_facts d LEFT JOIN counted c USING (visit_date, merchant, book, lead_product)
    """


def make_data(path=DATABASE, *, bawan=False):
    scenes = SCENES
    if bawan:
        scenes = [(name, round(volume * .63), *rates)
                  for name, volume, *rates in SCENES if name != '直播互动']
    senior_ids = tuple(range(len(BOOKS), len(BOOKS) + len(SENIOR_BOOKS)))
    books = BOOKS + SENIOR_BOOKS
    temporary = path.with_suffix('.tmp.duckdb')
    temporary.unlink(missing_ok=True)
    with duckdb.connect(str(temporary)) as con:
        con.execute('CREATE TABLE scenes (scene VARCHAR, volume INT, coverage DOUBLE, exposure DOUBLE, intent DOUBLE, success DOUBLE)')
        con.executemany('INSERT INTO scenes VALUES (?,?,?,?,?,?)', scenes)
        con.execute('CREATE TABLE merchants (mid INT, merchant VARCHAR, commission_rate DECIMAL(4,2), business_unit VARCHAR)')
        con.executemany('INSERT INTO merchants VALUES (?,?,?,?)', [(i, *m) for i, m in enumerate(MERCHANTS)])
        con.execute('CREATE TABLE books (bid INT, book VARCHAR, subject VARCHAR, grade VARCHAR)')
        con.executemany('INSERT INTO books VALUES (?,?,?,?)', [(i, *b) for i, b in enumerate(books)])
        con.execute('CREATE TABLE division_book_assignments (business_unit VARCHAR, requested_bid INT, bid INT)')
        con.executemany('INSERT INTO division_book_assignments VALUES (?,?,?)', [
            (division, requested, requested if requested in available + senior_ids or book == '未知' else available[requested % len(available)])
            for division, available in DIVISION_BOOKS.items() for requested, (book, _, _) in enumerate(books)
        ])
        con.execute('CREATE TABLE lead_product_catalog (merchant VARCHAR, bid INT, lead_product VARCHAR PRIMARY KEY)')
        products = [(merchant, bid, title) for merchant, titles in LEAD_PRODUCTS.items() for bid, title in titles]
        products.extend((merchant, bid, merchant + '·' + books[bid][0])
                        for merchant in LEAD_PRODUCTS for bid in senior_ids)
        con.executemany('INSERT INTO lead_product_catalog VALUES (?,?,?)', products)
        con.execute("""
        CREATE VIEW lead_product_assignments AS
        SELECT merchant, bid, lead_product, COUNT(*) OVER variants AS variant_count,
               ROW_NUMBER() OVER (variants ORDER BY lead_product) - 1 AS variant_index
        FROM lead_product_catalog WINDOW variants AS (PARTITION BY merchant, bid)
        """)
        con.execute('CREATE TABLE grade_filter_options (grade VARCHAR PRIMARY KEY, grade_rank INT NOT NULL)')
        con.executemany('INSERT INTO grade_filter_options VALUES (?,?)', [(grade, i) for i, grade in enumerate(GRADES, 1)])
        con.execute(f"CREATE MACRO team_leads() AS {365 if bawan else 620}")
        con.execute(f"CREATE MACRO cutoff() AS DATE '{CUTOFF}'")
        con.execute("CREATE MACRO draw(id, salt) AS (hash(id || ':' || salt) % 10000) / 10000.0")
        con.execute(f"""
        CREATE TABLE traffic_facts AS
        WITH cohort AS (
            SELECT cohort_date::DATE AS visit_date, s.*, n AS visit_rank,
                   '{"bw-" if bawan else ""}' || strftime(cohort_date, '%Y%m%d') || '-' || scene || '-' || n AS visitor_id
            FROM generate_series(DATE '{START}', cutoff(), INTERVAL 1 DAY) dates(cohort_date)
            CROSS JOIN scenes s
            CROSS JOIN range(306) visitors(n)
            -- Ramp up acquisition over the demo history, with school-term peaks.
            WHERE n >= 300 OR n < LEAST(300, volume
                * (.55 + .45 * date_diff('day', DATE '{START}', cohort_date)
                             / date_diff('day', DATE '{START}', cutoff()))
                * CASE WHEN month(cohort_date) IN (2, 3, 8, 9) THEN 1.15 ELSE 1 END
                * (0.80 + 0.33 * (hash(cohort_date, scene) % 100) / 100.0
                   + CASE WHEN dayofweek(cohort_date) IN (0, 6) THEN .22 ELSE 0 END))
        ), tagged AS (
            SELECT cohort.*, m.merchant, m.business_unit, b.book, b.subject, b.grade, p.lead_product,
                   CASE WHEN draw(visitor_id, 'identity') < .07 THEN '已有企微用户'
                        WHEN draw(visitor_id, 'identity') < .095 THEN '资格待核实'
                        WHEN draw(visitor_id, 'policy') >= coverage
                          THEN CASE WHEN draw(visitor_id, 'policy_reason') < .60
                                    THEN '商家规则限制' ELSE '访客不符合条件' END
                        ELSE '符合导粉条件' END AS eligibility
            FROM cohort
            JOIN merchants m ON m.mid = (hash(visitor_id || 'merchant') % {len(MERCHANTS)})
            JOIN division_book_assignments catalog
              ON catalog.business_unit = m.business_unit AND catalog.requested_bid =
                  CASE WHEN visit_rank >= 300 THEN {len(BOOKS)} + visit_rank % {len(SENIOR_BOOKS)}
                       ELSE hash(visitor_id || 'book') % {len(BOOKS)} END
            JOIN books b ON b.bid = catalog.bid
            LEFT JOIN lead_product_assignments p ON p.merchant = m.merchant AND p.bid = b.bid
                AND p.variant_index = hash(visitor_id || ':lead-product') % p.variant_count
        ), events AS (
            SELECT *,
                   eligibility = '符合导粉条件' AS eligible,
                   eligible AND draw(visitor_id, 'exposure') < exposure AS reached,
                   reached AND draw(visitor_id, 'intent') < intent AS initiated,
                   initiated AND draw(visitor_id, 'success') < success AS eventually_added,
                   CASE WHEN eventually_added THEN visit_date + (hash(visitor_id || 'delay') % 3)::INTEGER END AS candidate_date,
                   visit_date + {LEAD_DAYS} <= cutoff() AS mature,
                   initiated AND NOT eventually_added AND draw(visitor_id, 'match') < .21 AS unverifiable
            FROM tagged
        ), classified AS (
            SELECT *,
                   COALESCE(candidate_date <= cutoff(), FALSE) AS added,
                   CASE WHEN candidate_date <= cutoff() THEN candidate_date END AS added_date,
                   CASE WHEN NOT eligible THEN eligibility
                        WHEN added THEN '成功新增企微用户'
                        WHEN NOT mature THEN '观察中'
                        WHEN unverifiable THEN '发起后结果待核实'
                        WHEN initiated THEN '发起后未成功'
                        WHEN reached THEN '触达未发起'
                        ELSE '入口未触达' END AS outcome
            FROM events
        )
        SELECT visitor_id, visit_date::TIMESTAMP AS visit_date, scene, merchant, business_unit, book, subject, grade, lead_product,
               eligibility, outcome, added_date::TIMESTAMP AS added_date,
               1 AS visits, (1 + (hash(visitor_id || 'pages') % 5))::INTEGER AS pageviews,
               (12 + (hash(visitor_id || 'duration') % 245) + 35 * initiated::INTEGER)::INTEGER AS active_seconds,
               eligible::INTEGER AS eligible, mature::INTEGER AS mature,
               (mature AND eligible)::INTEGER AS mature_eligible,
               (mature AND reached)::INTEGER AS reached,
               (mature AND initiated)::INTEGER AS initiated,
               added::INTEGER AS added,
               (mature AND added)::INTEGER AS mature_added,
               (outcome IN ('发起后未成功','触达未发起','入口未触达'))::INTEGER AS lost,
               (outcome = '发起后结果待核实')::INTEGER AS pending_match,
               (outcome = '观察中')::INTEGER AS observing,
               (eligibility = '已有企微用户')::INTEGER AS existing
        FROM classified
        """)
        con.execute(f"""
        CREATE TABLE reception_facts AS
        WITH receptions AS (
            SELECT visitor_id, added_date::DATE AS added_on,
                   {RECEPTION_EXAMPLE} AS reception_mode,
                   added_date::DATE + (hash(visitor_id || CASE WHEN reception_mode = 'AI'
                       THEN ':ai-first-reply' ELSE ':human-first-reply' END) % 3)::INT AS reply_on
            FROM traffic_facts v WHERE added = 1
        )
        SELECT visitor_id, added_on, reception_mode,
               CASE WHEN reply_on <= cutoff() THEN reply_on END AS first_replied_on
        FROM receptions
        """)
        con.execute(f"""
        CREATE TABLE book_distribution_facts AS
        WITH distribution AS (
            SELECT cohort_date::TIMESTAMP AS visit_date, '图书扫码' AS scene, m.merchant, m.business_unit,
                   b.bid, b.book, b.subject, b.grade,
                   SUM(50 + hash(cohort_date, m.mid, catalog.requested_bid, 'issued-copies') % 51)::INT AS issued_copies
            FROM generate_series(DATE '{START}', cutoff(), INTERVAL 1 DAY) dates(cohort_date)
            CROSS JOIN merchants m
            JOIN division_book_assignments catalog ON catalog.business_unit = m.business_unit
            JOIN books b ON b.bid = catalog.bid
            WHERE b.book <> '未知'
            GROUP BY ALL
        )
        SELECT d.* EXCLUDE (bid, issued_copies), p.lead_product,
               (d.issued_copies // p.variant_count + (p.variant_index < d.issued_copies % p.variant_count)::INT
               )::INT AS issued_copies
        FROM distribution d JOIN lead_product_assignments p USING (merchant, bid)
        """)
        con.execute(f"""
        CREATE TABLE book_scan_shipments AS
        SELECT visitor_id, visit_date::DATE AS scanned_on,
               visit_date::DATE - (hash(visitor_id || ':shipment-gap') %
                   LEAST(15, 1 + date_diff('day', DATE '{START}', visit_date)))::INT AS shipped_on
        FROM traffic_facts
        WHERE scene = '图书扫码' AND book <> '未知'
        """)
        dimensions = 'v.visitor_id, v.visit_date, v.scene, v.merchant, v.business_unit, v.book, v.subject, v.grade, v.lead_product'
        con.execute(f"""
        CREATE TABLE funnel_facts AS
        SELECT {dimensions}, step.stage, step.reached
        FROM traffic_facts v
        CROSS JOIN LATERAL (VALUES
            ('1 可导粉', v.mature_eligible),
            ('2 入口触达', v.reached),
            ('3 发起添加', v.initiated),
            ('4 确认新增企微用户', v.mature_added)
        ) step(stage, reached)
        WHERE v.mature = 1
        """)
        con.execute(f"""
        CREATE TABLE order_facts AS
        WITH decisions AS (
            SELECT {dimensions}, v.added_date,
              CASE WHEN draw(v.visitor_id, 'order_accept') <
                     CASE WHEN v.scene IN ('活动落地页', '客服咨询') THEN .39 ELSE .25 END
                -- Most convert in the first month. Others buy after later terms.
                THEN v.added_date::DATE + CASE
                  WHEN draw(v.visitor_id, 'first_window') < .67 THEN (hash(v.visitor_id || 'first_delay') % 30)::INT
                  WHEN draw(v.visitor_id, 'first_window') < .88 THEN 30 + (hash(v.visitor_id || 'first_delay') % 90)::INT
                  WHEN draw(v.visitor_id, 'first_window') < .97 THEN 120 + (hash(v.visitor_id || 'first_delay') % 240)::INT
                  ELSE 360 + (hash(v.visitor_id || 'first_delay') % 365)::INT END
              END AS first_date,
              CASE WHEN draw(v.visitor_id, 'repeat_window') < .5 THEN 2 + (hash(v.visitor_id || 'second_delay') % 21)::INT
                   WHEN draw(v.visitor_id, 'repeat_window') < .9 THEN 23 + (hash(v.visitor_id || 'second_delay') % 120)::INT
                   ELSE 143 + (hash(v.visitor_id || 'second_delay') % 365)::INT END AS repeat_gap
            FROM traffic_facts v WHERE v.added = 1
        ), candidates AS (
            SELECT d.* EXCLUDE (repeat_gap), i AS order_index,
              CASE i WHEN 1 THEN first_date
                WHEN 2 THEN first_date + repeat_gap
                WHEN 3 THEN first_date + repeat_gap + 2 + (hash(visitor_id || 'third_delay') % 120)::INT END AS pay_day
            FROM decisions d CROSS JOIN range(1,4) ord(i)
            WHERE first_date IS NOT NULL AND (
                i = 1 OR (i = 2 AND draw(visitor_id, 'second') < .27)
                      OR (i = 3 AND draw(visitor_id, 'second') < .27 AND draw(visitor_id, 'third') < .30)
            )
        ), pricing AS (
            SELECT c.*, visitor_id || '-' || order_index AS order_id,
              CASE order_index WHEN 1 THEN '入门体验课'
                WHEN 2 THEN CASE WHEN draw(visitor_id, 'same_course') < .25 THEN '入门体验课' ELSE '专项提升课' END
                ELSE '系统进阶课' END AS product,
              CASE order_index WHEN 1 THEN 29 + (hash(visitor_id || 'price') % 6) * 20
                WHEN 2 THEN 59 + (hash(visitor_id || 'price2') % 6) * 30
                ELSE 199 + (hash(visitor_id || 'price3') % 6) * 40 END::DECIMAL(12,2) AS paid,
              CASE WHEN pay_day + {REFUND_POST_DAYS} <= cutoff() AND draw(visitor_id || order_index, 'refund') < .04
                THEN TRUE ELSE FALSE END AS refunded
            FROM candidates c WHERE pay_day <= cutoff()
        )
        SELECT *, pay_day::TIMESTAMP AS pay_date,
               (CASE WHEN refunded THEN paid ELSE 0 END)::DECIMAL(12,2) AS refund,
               (CASE WHEN refunded THEN 0 ELSE paid END)::DECIMAL(12,2) AS net_paid
        FROM pricing
        """)
        con.execute(f"""
        CREATE TABLE nurture_facts AS
        WITH activity AS (
            SELECT visitor_id,
                   SUM((pay_day <= added_date::DATE + 7 AND order_index = 1)::INT) AS first7,
                   SUM((pay_day <= added_date::DATE + 30 AND order_index = 1)::INT) AS first30,
                   MAX((pay_day <= added_date::DATE + 30 AND order_index = 2)::INT) AS repeat30,
                   MAX((pay_day <= added_date::DATE + 30 AND order_index = 2 AND product = '入门体验课')::INT) AS repeat_same30,
                   MAX((pay_day <= added_date::DATE + 30 AND order_index = 2 AND product <> '入门体验课')::INT) AS repeat_cross30
            FROM order_facts GROUP BY visitor_id
        )
        SELECT {dimensions}, v.added_date, v.added,
               (v.added_date::DATE + 7 <= cutoff())::INT AS mature7,
               (v.added_date::DATE + 30 <= cutoff())::INT AS mature30,
               CASE WHEN mature7 = 1 THEN COALESCE(first7,0) ELSE 0 END AS first7,
               CASE WHEN mature30 = 1 THEN COALESCE(first30,0) ELSE 0 END AS first30,
               CASE WHEN mature30 = 1 THEN COALESCE(repeat30,0) ELSE 0 END AS repeat30,
               CASE WHEN mature30 = 1 THEN COALESCE(repeat_same30,0) ELSE 0 END AS repeat_same30,
               CASE WHEN mature30 = 1 THEN COALESCE(repeat_cross30,0) ELSE 0 END AS repeat_cross30,
               CASE WHEN draw(v.visitor_id, 'activation') < .64 AND v.added_date::DATE + 1 <= cutoff()
                     THEN 1 ELSE 0 END AS activated
        FROM traffic_facts v LEFT JOIN activity USING(visitor_id)
        WHERE v.added = 1
        """)
        seed_fan_value_factors(con, """
            SELECT v.grade, COUNT(DISTINCT v.visitor_id), SUM(o.net_paid * m.commission_rate)
            FROM nurture_facts v JOIN merchants m USING (merchant)
            LEFT JOIN order_facts o ON o.visitor_id = v.visitor_id GROUP BY v.grade
        """, bawan=bawan)
        con.execute("""
        CREATE TABLE settlement_facts AS
        WITH calendar AS (
            SELECT o.*, m.mid,
                   (m.commission_rate * COALESCE(f.factor, 1))::DECIMAL(10,8) AS commission_rate,
                   (date_trunc('month', pay_day)::DATE + CASE WHEN day(pay_day) >= 16 THEN 15 ELSE 0 END) AS period_start,
                   CASE WHEN day(pay_day) <= 15 THEN date_trunc('month', pay_day)::DATE + 15
                        ELSE (last_day(pay_day) + 1)::DATE END AS period_end
            FROM order_facts o JOIN merchants m USING(merchant)
            LEFT JOIN fan_value_factors f USING(grade)
        ), ledger AS (
            SELECT *, period_end + 3 AS bill_date, period_end + 11 + mid * 2 AS cleared_date,
                   round(net_paid * commission_rate, 2)::DECIMAL(12,2) AS platform_share,
                   CASE WHEN net_paid = 0 THEN '全额退款'
                        WHEN cleared_date <= cutoff() THEN '已结算'
                        WHEN bill_date <= cutoff() THEN '待结算'
                        ELSE '待出账' END AS settlement_state
            FROM calendar
        )
        SELECT *,
               (net_paid - platform_share)::DECIMAL(12,2) AS merchant_share,
               CASE WHEN settlement_state = '已结算' THEN platform_share ELSE 0 END AS settled_share,
               CASE WHEN settlement_state = '待结算' THEN platform_share ELSE 0 END AS pending_share,
               CASE WHEN settlement_state = '待出账' THEN platform_share ELSE 0 END AS unbilled_share,
               CASE WHEN bill_date <= cutoff() AND net_paid > 0 THEN
                     strftime(period_start, '%Y%m%d') || '-M' || (mid+1)
                     ELSE '尚未出账' END AS bill_id,
               period_start::TIMESTAMP AS settlement_period
        FROM ledger
        """)
        seed_production_value(con, bawan=bawan)
        verify(con, bawan=bawan)
    temporary.replace(path)


def verify(con, *, bawan=False):
    def assert_empty(sql):
        assert con.execute(sql).fetchone()[0] == 0, sql

    assert_empty("""SELECT count(*) FROM traffic_facts WHERE mature_eligible <>
        mature_added + lost + pending_match OR mature_added > initiated OR initiated > reached
        OR reached > mature_eligible OR eligible > visits""")
    assert_empty("""SELECT count(*) - count(DISTINCT visitor_id) FROM traffic_facts""")
    assert_empty("""SELECT count(*) FROM (
        SELECT m.merchant FROM merchants m LEFT JOIN lead_product_catalog p USING (merchant)
        LEFT JOIN book_distribution_facts d USING (merchant, lead_product)
        GROUP BY m.merchant HAVING COUNT(DISTINCT d.lead_product) <> COUNT(DISTINCT p.lead_product)
    )""")
    assert_empty("""SELECT count(*) FROM traffic_facts v LEFT JOIN lead_product_catalog p
        USING (merchant, lead_product) LEFT JOIN books b USING (bid)
        WHERE v.book <> '未知' AND (p.lead_product IS NULL OR v.book <> b.book)""")
    assert_empty("""SELECT count(*) FROM traffic_facts v LEFT JOIN reception_facts r USING (visitor_id)
        WHERE (v.added = 1) <> (r.visitor_id IS NOT NULL)
           OR r.added_on <> v.added_date::DATE
           OR r.first_replied_on NOT BETWEEN r.added_on AND cutoff()""")
    assert_empty("""SELECT count(*) - count(DISTINCT visitor_id) FROM reception_facts""")
    assert_empty("""SELECT count(*) FROM (
        SELECT s.shipped_on, v.merchant, v.lead_product, COUNT(*) AS scans
        FROM book_scan_shipments s JOIN traffic_facts v USING (visitor_id)
        GROUP BY ALL
    ) matched LEFT JOIN book_distribution_facts d
         ON (matched.shipped_on, matched.merchant, matched.lead_product) = (d.visit_date::DATE, d.merchant, d.lead_product)
    WHERE d.issued_copies IS NULL OR matched.scans > d.issued_copies""")
    assert_empty("""SELECT count(*) FROM books WHERE grade NOT IN (SELECT grade FROM grade_filter_options)""")
    assert_empty(f"""SELECT count(*) FROM ({book_journey_sql('cutoff()')})
        WHERE issued_copies < first_scans OR first_scans < wecom_adds OR wecom_adds < ai_receptions""")
    assert_empty("""SELECT count(*) FROM traffic_facts v
        WHERE v.scene = '图书扫码' AND v.book <> '未知'
        AND NOT EXISTS (SELECT 1 FROM book_distribution_facts d
            WHERE (d.visit_date, d.merchant, d.lead_product) = (v.visit_date, v.merchant, v.lead_product))""")
    assert_empty("""SELECT count(*) - count(DISTINCT order_id) FROM order_facts""")
    assert_empty("""SELECT count(*) FROM order_facts o JOIN traffic_facts v USING(visitor_id)
        WHERE o.pay_date < v.added_date OR o.added_date IS NULL OR o.scene <> v.scene OR o.merchant <> v.merchant""")
    assert_empty("""SELECT count(*) FROM nurture_facts WHERE first7 > mature7 OR first30 > mature30
        OR repeat30 > first30 OR repeat30 <> repeat_same30 + repeat_cross30""")
    assert_empty("""SELECT count(*) FROM settlement_facts WHERE
        net_paid <> paid - refund OR net_paid <> merchant_share + platform_share
        OR platform_share <> settled_share + pending_share + unbilled_share""")
    assert_empty("""SELECT COUNT(*) FROM value_orders o JOIN value_touches t USING (offer_id)
        JOIN value_catalog c ON c.grade = t.grade AND c.sku = t.sku
        WHERE o.unit_rebate IS DISTINCT FROM c.unit_rebate
           OR o.unit_price IS DISTINCT FROM CASE WHEN o.sale_channel = '企微' THEN c.wecom_price ELSE c.unit_price END""")
    assert_empty("""SELECT COUNT(*) FROM value_orders
        WHERE sku IS NULL OR unit_price IS NULL OR unit_rebate IS NULL OR unit_price <= 0 OR unit_rebate <= 0
           OR (sale_channel = '企微' AND unit_rebate <= unit_price)
           OR (sale_channel = '直播' AND unit_rebate >= unit_price)""")
    assert_empty("""SELECT ABS((SELECT SUM(paid) FROM value_events)
                              - (SELECT SUM(unit_price) FROM value_orders))""")
    assert_empty("""SELECT ABS((SELECT SUM(rebate) FROM value_events)
                              - (SELECT SUM(unit_rebate) FROM value_orders))""")
    if bawan:
        assert_empty("SELECT COUNT(*) FROM value_events WHERE sale_channel = '直播'")
    for fact in ('traffic', 'funnel', 'order', 'nurture', 'settlement'):
        print(f'{fact}:', con.execute(f'SELECT count(*) FROM {fact}_facts').fetchone()[0])
    print('核对通过：访客及订单唯一、漏斗递减、流失与待核实对账、支付与分成对账')


if __name__ == '__main__':
    make_data()
    make_data(BAWAN_DATABASE, bawan=True)
