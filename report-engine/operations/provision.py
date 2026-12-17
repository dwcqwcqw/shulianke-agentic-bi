"""Install the five editable native dashboards into the existing local Superset."""

import argparse
import os
from calendar import monthrange
from contextlib import ExitStack
import json
from collections import defaultdict
from datetime import timedelta

import duckdb
from superset import db
from superset.app import create_app

from demo_data import BAWAN_DATABASE, BAWAN_NAME, BOOK_JOURNEY_STAGES, DATABASE, GRADES
from finance import (
    FINANCE_LEDGER, FINANCE_LEDGER_SQL, FINANCE_LEDGER_VIEW_SQL, FINANCE_PROFIT, FINANCE_PROFIT_VIEW_SQL,
    FINANCE_COMMERCE, FINANCE_COMMERCE_SQL, FINANCE_UNITS, FINANCE_UNITS_SQL, FINANCE_RATES, FINANCE_RATES_SQL,
    FINANCE_PRODUCTS, FINANCE_PRODUCTS_SQL, FINANCE_STATUSES, FINANCE_STATUSES_SQL,
)
from production_value import (
    ACTIVITY as VALUE_ACTIVITY, LIFECYCLE as VALUE_LIFECYCLE, PRODUCTS as VALUE_PRODUCTS, GRADES as VALUE_GRADES,
    PURCHASE_DELAYS as VALUE_PURCHASE_DELAYS, VISUALS as VALUE_VISUALS, WECOM_FUNNEL as VALUE_WECOM_FUNNEL, LIVE_FUNNEL as VALUE_LIVE_FUNNEL,
    LIFE_METRICS, LIVE_COLUMNS, MONTH_COLUMNS, PRODUCT_COLUMNS, SOURCE_COLUMNS, SOURCES as VALUE_SOURCES,
    VALUE_DATASETS, VALUE_DATE, VALUE_METRICS, VISUAL_BASE, VISUAL_COUNT, VISUAL_RATE, WECOM_CALCULATIONS, WECOM_FUNNEL_VALUE, WECOM_STAGES,
    LIVE_FUNNEL_VALUE, LIVE_FUNNEL_NOTE, LIVE_STAGES, visual_labels,
)
from bookln_source import (
    DATABASE as BOOKLN_DATABASE, DESCRIPTIONS as BOOKLN_FACTS, PLATFORM as BOOKLN_PLATFORM,
    APPLICATION as BOOKLN_APPLICATION, MONTHLY as BOOKLN_MONTHLY, READERS as BOOKLN_READERS,
    PLACEMENT as BOOKLN_PLACEMENT, CHANNEL_DAILY, PROJECT_PROFILE, PROJECT_COVERAGE,
)
from observation import (
    COHORT_COUNTS, DATE_MODE_COLUMN, OBSERVATION_COLUMN, OBSERVATION_DEFAULT, OBSERVED_DATASETS, PROFILE_PROVINCES, describe_observed,
    LTV_FANS, LTV_ORDERS, LTV_AGES, OVERVIEW_JOURNEY, OVERVIEW_FUNNEL, OVERVIEW_SALES,
)

# Each team has independent facts, native charts and filter state.
BAWAN = os.environ.get('OPERATIONS_TEAM') == 'bawan'
DATABASE_NAME = '云梯经营场景（模拟数据）'
CHANNEL_NAME = '书链数据（飞书快照）'
if BAWAN:
    FINANCE_COMMERCE_SQL = FINANCE_COMMERCE_SQL.replace('书链客', '八腕智能')
    DATABASE = BAWAN_DATABASE
    DATABASE_NAME = BAWAN_NAME
    BOOKLN_DATABASE = DATABASE.with_name('bawan-channels.duckdb')
    CHANNEL_NAME = '八腕智能流量（模拟数据）'


def dashboard_slug(slug):
    return slug.replace('yunti-ops-', 'yunti-ops-bawan') if BAWAN else slug


VISIT = 'traffic_facts'
FUNNEL = 'funnel_facts'
ORDER = 'order_facts'
NURTURE = 'nurture_facts'
SETTLE = 'settlement_facts'
FAN_VALUE = 'fan_value_facts'
RECEPTION_COHORT = 'reception_cohort_facts'
OVERVIEW_DATE_FILTER_ID = 'NATIVE_FILTER-ops-overview_date'
FAN_PROFILE = 'fan_profile_facts'
GRADE_OPTIONS = 'grade_filter_options'
SUBJECT_OPTIONS = 'subject_filter_options'
OVERVIEW_FILTER_OPTIONS = {
    'grade': 'overview_grade_options',
    'subject': 'overview_subject_options',
    'lead_product': 'overview_lead_product_options',
}
OVERVIEW_COMMERCE = 'overview_merchant_options'
OVERVIEW_BUSINESS_UNITS = 'overview_business_unit_options'
COMMERCE_FIELDS = ('business_unit', 'merchant')
FILTER_OPTION_DATASETS = {
    GRADE_OPTIONS, SUBJECT_OPTIONS, OVERVIEW_COMMERCE, OVERVIEW_BUSINESS_UNITS, *OVERVIEW_FILTER_OPTIONS.values(),
    FINANCE_COMMERCE, FINANCE_UNITS, FINANCE_RATES, FINANCE_PRODUCTS, FINANCE_STATUSES, VALUE_PRODUCTS, VALUE_GRADES, VALUE_SOURCES,
}
UNLABELLED = '未知'
EDUCATION_STAGES = ('少儿', '小学', '初中', '高中')
COUNT = ',.0f'
PCT = '.1%'
MONEY = ',.0f'
MONEY_DETAIL = ',.2f'
TABLE_PAGE_LENGTH = 6
COHORT_PAGE_LENGTH = 9
TIME_FIELDS = {'visit_date', 'added_date', 'pay_date', 'settlement_period'}
LABELS = {
    'indicator': '指标', 'sale_channel': '成交渠道',
    'income_period': '收入周期', 'value_month': '月份', 'age': '加企微后天数', 'product_type': '商品类型',
    'teacher': '老师', 'product_grades': '适用年级',
    'visit_date': '归因日期', 'added_date': '新增用户日期', 'pay_date': '支付日期',
    OBSERVATION_COLUMN: '观察周期',
    'settlement_period': '结算周期起日', 'scene': '场景', 'merchant': '商家', 'business_unit': '事业部',
    'source_business_unit': '来源事业部',
    'book': '商品', 'lead_product': '引流图书', 'subject': '学科', 'grade': '年级', 'stage': '阶段',
    'eligibility': '可导粉资格', 'outcome': '路径结果', 'product': '课程',
    'settlement_state': '状态', 'bill_id': '账单批次', 'order_id': '订单编号',
    'commission_rate': '约定分成比例', 'order_index': '第几笔支付',
    'traffic_day': '统计日期', 'pay_day_label': '支付日', 'settlement_period_label': '结算周期',
    'fan_ref': '用户编号', 'purchase_number': '第几次购买', 'purchase_stage': '购买次序',
    'purchased_product': '购买商品', 'ltv_age': '进入企微后天数',
    'journey_day': '统计日期', 'cohort_week': '统计周起日', 'pay_week_label': '支付周起日', 'revenue_step': '收入项目',
    'paid': '实付（元）', 'refund': '退款（元）', 'net_paid': '净实付（元）', 'platform_share': '平台分成（元）',
    'ai_revenue': 'AI 收入（元）', 'ai_token_cost': 'Token 成本（元）',
    'cumulative_platform_share': '用户累计贡献（元）',
    'finance_day': '自然日', 'finance_month': '月份',
    'finance_status': '结算状态', 'finance_paid_day': '付款日', 'rate_band': '结算年级',
    'entity': '核算主体', 'order_ref': '关联订单', 'event_kind': '事件类型',
    'sold_category': '商品类型', 'sold_product': '售卖商品',
    'repeat_kind': '复购方式',
    'grade_rank': '年级顺序', 'subject_rank': '学科顺序',
    'province': '省份', 'province_code': '省级代码',
    'application': '应用', 'stat_month': '统计月份',
    'education_stage': '学段', 'reader_subject': '学科',
    'ad_target': '投放目标', 'placement': '广告位', 'placement_day': '投放日期', 'plan_id': '计划 ID',
}
CHANNELS_SLUG = 'yunti-ops-traffic'
PROJECT_RANGE = None
PROJECT_PREVIEW = False
if BOOKLN_DATABASE.exists():
    with duckdb.connect(str(BOOKLN_DATABASE), read_only=True) as bookln:
        if bookln.execute('SELECT 1 FROM information_schema.tables WHERE table_name = ?',
                          [PROJECT_COVERAGE]).fetchone():
            coverage = bookln.execute(f'SELECT * FROM {PROJECT_COVERAGE}').fetchone()
            if coverage:
                PROJECT_RANGE = coverage[:2]
                PROJECT_PREVIEW = coverage[2:] == ('preview',)

# Mainland six-three curriculum with English and separate junior sciences.
# Grade 2 also has an English product under the early-start option.
# Senior grades use the subject catalog because schools schedule courses and electives.
PRESCHOOL = ('健康', '语言', '社会', '科学', '艺术')
BASIC = ('语文', '数学', '英语', '道德与法治')
ACTIVITIES = ('体育与健康', '艺术', '劳动', '综合实践活动')
PRIMARY = BASIC + ('科学',) + ACTIVITIES
JUNIOR = BASIC + ('历史',)
SENIOR = ('语文', '数学', '英语', '思想政治', '历史', '地理',
          '物理', '化学', '生物学', '信息技术',
          '通用技术') + ACTIVITIES
CURRICULUM = {
    **dict.fromkeys(GRADES[:3], PRESCHOOL),
    '一年级': tuple(subject for subject in PRIMARY if subject != '英语'),
    '二年级': PRIMARY,
    **dict.fromkeys(GRADES[5:9], BASIC + ('科学', '信息科技') + ACTIVITIES),
    '初一': JUNIOR + ('地理', '生物学', '信息科技') + ACTIVITIES,
    '初二': JUNIOR + ('地理', '物理', '生物学', '信息科技') + ACTIVITIES,
    '初三': JUNIOR + ('物理', '化学') + ACTIVITIES,
    **dict.fromkeys(GRADES[12:15], SENIOR),
    '未知': ('未知',),
}
ALL_SUBJECTS = list(dict.fromkeys(subject for subjects in CURRICULUM.values() for subject in subjects))
SUBJECT_OPTIONS_SQL = (
    'SELECT grade, subject, subject_rank FROM (VALUES '
    + ', '.join(
        f"('{grade}', '{subject}', {rank})"
        for grade, subjects in CURRICULUM.items()
        for rank, subject in enumerate(subjects, 1)
    )
    + ') AS curriculum(grade, subject, subject_rank)'
)
VIRTUAL_DATASET_SQL = {
    **VALUE_DATASETS,
    SUBJECT_OPTIONS: SUBJECT_OPTIONS_SQL,
    OVERVIEW_FILTER_OPTIONS['grade']: f"SELECT * FROM {GRADE_OPTIONS} WHERE grade <> '{UNLABELLED}'",
    OVERVIEW_FILTER_OPTIONS['subject']: f"SELECT * FROM ({SUBJECT_OPTIONS_SQL}) WHERE subject <> '{UNLABELLED}'",
    OVERVIEW_FILTER_OPTIONS['lead_product']: (
        'SELECT business_unit, merchant, lead_product FROM lead_product_catalog JOIN merchants USING (merchant)'
    ),
    OVERVIEW_COMMERCE: 'SELECT DISTINCT business_unit, merchant FROM merchants',
    OVERVIEW_BUSINESS_UNITS: "SELECT DISTINCT business_unit FROM merchants UNION ALL SELECT '全部'",
    FINANCE_LEDGER: FINANCE_LEDGER_VIEW_SQL,
    FINANCE_PROFIT: FINANCE_PROFIT_VIEW_SQL,
    FINANCE_COMMERCE: FINANCE_COMMERCE_SQL,
    FINANCE_UNITS: FINANCE_UNITS_SQL,
    FINANCE_RATES: FINANCE_RATES_SQL,
    FINANCE_PRODUCTS: FINANCE_PRODUCTS_SQL,
    FINANCE_STATUSES: FINANCE_STATUSES_SQL,
    **OBSERVED_DATASETS,
}
# A second timestamp axis would make Superset include the visit timestamp in
# the series data. Ordered date labels preserve the source-cohort time filter.
DISPLAY_COLUMNS = {
    FINANCE_LEDGER: {'finance_day': "strftime(visit_date, '%Y-%m-%d')"},
    BOOKLN_PLATFORM: {'traffic_day': "strftime(visit_date, '%Y-%m-%d')"},
    CHANNEL_DAILY: {'traffic_day': "strftime(visit_date, '%Y-%m-%d')"},
    ORDER: {'pay_day_label': "strftime(pay_date, '%Y-%m-%d')"},
    NURTURE: {'repeat_kind': "CASE WHEN repeat_same30 = 1 THEN '同课程' WHEN repeat_cross30 = 1 THEN '跨课程' ELSE '未复购' END"},
    SETTLE: {'settlement_period_label': "strftime(settlement_period, '%Y-%m-%d')"},
    OVERVIEW_JOURNEY: {'journey_day': "strftime(visit_date, '%Y-%m-%d')",
                       'cohort_week': "strftime(date_trunc('week', visit_date), '%Y-%m-%d')"},
    LTV_ORDERS: {'pay_week_label': "strftime(date_trunc('week', CAST(pay_day_label AS DATE)), '%Y-%m-%d')"},
}
FACTS = {
    VALUE_VISUALS: '产值明细的流程指标图，共用日期、观察周期、年级、商家、引流商品和在售商品筛选。',
    VALUE_WECOM_FUNNEL: '按新增企微批次跟踪留存用户点击和购买链接后的实际转化。',
    VALUE_LIVE_FUNNEL: '按同一场直播关联受邀、到课、完课、作业和课程订单。',
    VALUE_ACTIVITY: '模拟 AI 企微用户的实际成交和各渠道转化事件，可按经营日或进粉日查询。',
    VALUE_PURCHASE_DELAYS: '以加企微日为起点的首购和购买第二种商品的耗时。',
    VALUE_LIFECYCLE: '同批 AI 企微用户在达到各生命周期节点时的留存和购买情况。',
    VALUE_SOURCES: '产值明细的商家与引流商品对应关系。',
    VALUE_PRODUCTS: '产值明细的在售商品筛选目录。',
    VALUE_GRADES: '产值明细的模拟用户年级。',
    VISIT: '每个演示访客一条来源记录，含可导粉资格、路径结果和成熟状态。',
    FUNNEL: '同一批可导粉访客在各步骤的到达标记，使用已成熟的访问批次。',
    ORDER: '每笔成功支付一行，归因到来源访客。退款按样本截至日入账。',
    NURTURE: '每位新增用户一行，记录互动、固定窗口首购和复购。',
    LTV_FANS: '每位新增用户一行，含观察期内的支付次数、商品数与累计价值。',
    LTV_ORDERS: '每笔成功支付一行，按用户记录购买次序、商品、支付及退款。',
    LTV_AGES: '每个已达到的生命周期节点保留一条用户记录，含截至节点的累计价值。',
    SETTLE: '每笔订单一行，含退款、分成归属、会计周期和结算状态。',
    FINANCE_LEDGER: '按自然日记录书链客销售入账和商务事业部导粉结算。',
    FINANCE_PROFIT: '书链客、两个商务事业部及合并口径的收入、费用和净利演示数据。',
    FINANCE_COMMERCE: '分成结算的事业部及商家选项。',
    FINANCE_UNITS: '分成结算的事业部选项，全部表示查看公司合并。',
    FINANCE_RATES: '书链客向商务事业部结算新增企微用户的年级单价。',
    FINANCE_PRODUCTS: '销售商品及商品类型筛选选项。',
    FINANCE_STATUSES: '导粉付款的结算状态筛选选项。',
    FAN_VALUE: '每位新增企微用户一行，汇总平台分成、模拟 AI 收入与 Token 成本。',
    RECEPTION_COHORT: '按进粉日期和模拟接待类型跟踪首购、首次复购和成交笔数。',
    FAN_PROFILE: '每位新增企微用户一行，年级和学科来自来源商品，地域为示例。',
    OVERVIEW_JOURNEY: '每位归因访客的访问、加企微和从企微进入 AI 私域的阶段记录。',
    OVERVIEW_FUNNEL: '模拟图书发行批次及首次扫码、确认加企微、首次 AI 回复的四个阶段。',
    GRADE_OPTIONS: '年级筛选选项，按幼儿园、小学、初中、高中顺序排列。',
    SUBJECT_OPTIONS: '按学段及年级匹配的国家课程科目与学前发展领域。',
    OVERVIEW_BUSINESS_UNITS: '经营总览的事业部选择，全部表示查看所有事业部。',
    OVERVIEW_COMMERCE: '经营总览的事业部与商家筛选选项。',
    OVERVIEW_SALES: '与产值明细共用售卖商品目录和企微、直播成交事件。',
    **{fact: '经营总览已标注的维度筛选选项。' for fact in OVERVIEW_FILTER_OPTIONS.values()},
    **BOOKLN_FACTS,
}
METRICS = defaultdict(dict)


def add_metrics(fact, entries):
    for key, label, sql, fmt in entries:
        METRICS[fact][key] = (label, sql, fmt)


def total(key, label, column=None, fmt=COUNT, *, empty_zero=False):
    expression = f'SUM({column or key})'
    return key, label, f'COALESCE({expression}, 0)' if empty_zero else expression, fmt


def ratio(key, label, numerator, denominator, fmt=PCT):
    return key, label, f'1.0 * ({numerator}) / NULLIF(({denominator}), 0)', fmt


add_metrics(VALUE_ACTIVITY, [(key, *metric) for key, metric in VALUE_METRICS.items()])
OVERVIEW_SALES_METRICS = ('buyers', 'orders', 'gmv', 'wecom_gmv', 'live_gmv', 'rebate_total')
add_metrics(OVERVIEW_SALES, [(key, *VALUE_METRICS[key]) for key in OVERVIEW_SALES_METRICS])
add_metrics(VALUE_VISUALS, [
    ('visual_count', '人数', VISUAL_COUNT, COUNT),
    ('visual_base', '分母人数', VISUAL_BASE, COUNT),
    ('visual_rate', '转化率', VISUAL_RATE, PCT),
])
add_metrics(VALUE_PURCHASE_DELAYS, [('purchase_days', '加企微后天数', 'MAX(purchase_days)', COUNT)])
add_metrics(VALUE_WECOM_FUNNEL, [('visual_count', '人数', WECOM_FUNNEL_VALUE, COUNT)])
add_metrics(VALUE_LIVE_FUNNEL, [('visual_count', '人数', LIVE_FUNNEL_VALUE, COUNT)])
add_metrics(VALUE_LIFECYCLE, [(key, *metric) for key, metric in LIFE_METRICS.items()])
add_metrics(VALUE_ACTIVITY, [('latest_value_month', '月份顺序', 'MAX(visit_date)', '')])
add_metrics(VALUE_LIFECYCLE, [('lifecycle_order', '生命周期顺序', '-MIN(age)', COUNT)])
add_metrics(VISIT, [
    total('visits', '访客人数'), total('pageviews', '浏览次数'),
    ('avg_seconds', '人均停留秒数', 'AVG(active_seconds)', ',.1f'),
    total('eligible', '可导粉人数'), total('mature_eligible', '成熟可导粉人数'),
    total('added', '新增企微用户'), total('mature_added', '成熟新增人数'),
    total('observing', '观察中人数'), total('pending_match', '结果待核实人数'),
    total('lost', '可导未成功人数'), total('existing', '已有企微用户人数'),
    ('records', '人数', 'COUNT(*)', COUNT),
    ratio('coverage', '可导粉覆盖率', 'SUM(eligible)', 'SUM(visits)'),
    ratio('overall', '整体导粉率', 'SUM(mature_added)', 'SUM(mature)'),
    ratio('conversion', '可导粉转化率', 'SUM(mature_added)', 'SUM(mature_eligible)'),
    ratio('reach_rate', '入口触达率', 'SUM(reached)', 'SUM(mature_eligible)'),
    ratio('intent_rate', '触达到发起率', 'SUM(initiated)', 'SUM(reached)'),
    ratio('success_rate', '发起到确认率', 'SUM(mature_added)', 'SUM(initiated)'),
])
add_metrics(FUNNEL, [total('reached', '到达人数')])
add_metrics(OVERVIEW_JOURNEY, [
    total('visits', '累计流量（访客）'),
    total('added', '新增企微用户'),
    total('private_entries', '进入 AI 私域 · 预览'),
    total('linked_entries', '同批进入智能私域人数'),
    ratio('wecom_rate', '访客加企微率', 'SUM(linked_additions)', 'SUM(visits)'),
    ratio('private_rate', '企微进入智能私域率', 'SUM(linked_entries)', 'SUM(added)'),
])
add_metrics(OVERVIEW_FUNNEL, [
    total('people', '阶段数量'),
    *((field, label, f"COALESCE(SUM(people) FILTER (WHERE stage = '{label}'), 0)", COUNT)
      for field, label, _ in BOOK_JOURNEY_STAGES),
])
for fact in (GRADE_OPTIONS, OVERVIEW_FILTER_OPTIONS['grade'], VALUE_GRADES):
    add_metrics(fact, [('grade_order', '年级顺序', 'MIN(grade_rank)', COUNT)])
grade_positions = ' '.join(f"WHEN '{grade}' THEN {rank}" for rank, grade in enumerate(GRADES, 1))
for fact in (VISIT, FAN_VALUE, FAN_PROFILE, PROJECT_PROFILE, OVERVIEW_JOURNEY, FINANCE_LEDGER):
    add_metrics(fact, [('grade_order', '年级顺序',
                        f'MIN(CASE grade {grade_positions} ELSE {len(GRADES) + 1} END)', COUNT)])
for fact in (SUBJECT_OPTIONS, OVERVIEW_FILTER_OPTIONS['subject']):
    add_metrics(fact, [('subject_order', '学科顺序', 'MIN(subject_rank)', COUNT)])
add_metrics(FINANCE_UNITS, [
    ('business_unit_order', '事业部顺序',
     "MIN(CASE business_unit WHEN '全部' THEN 0 WHEN '书链客' THEN 1 WHEN '书链' THEN 2 "
     "WHEN '书链通' THEN 3 ELSE 4 END)", COUNT),
])
add_metrics(ORDER, [
    ('orders', '支付订单数', 'COUNT(*)', COUNT),
    ('payers', '支付人数', 'COUNT(DISTINCT visitor_id)', COUNT),
    total('paid', '实付金额（元）', fmt=MONEY_DETAIL),
    total('refund', '退款金额（元）', fmt=MONEY_DETAIL),
    total('net_paid', '净实付（元）', fmt=MONEY_DETAIL),
    ratio('aov', '订单客单价（元）', 'SUM(paid)', 'COUNT(*)', MONEY_DETAIL),
])
add_metrics(NURTURE, [
    total('added', '新增企微用户'), total('activated', '已互动用户数'),
    total('mature7', '已满7天用户数'), total('mature30', '已满30天用户数'),
    total('first7', '7天首购人数'), total('first30', '30天首购人数'),
    total('repeat30', '30天复购人数'), total('repeat_same30', '同课程复购人数'),
    total('repeat_cross30', '跨课程复购人数'),
    ratio('first_rate7', '7天首购率', 'SUM(first7)', 'SUM(mature7)'),
    ratio('first_rate30', '30天首购率', 'SUM(first30)', 'SUM(mature30)'),
    ratio('repeat_rate30', '30天复购率', 'SUM(repeat30)', 'SUM(first30)'),
])
LTV_PER_FAN = [
    ratio('share_per_fan', '单粉 LTV（元）', 'SUM(platform_share)', 'COUNT(*)', MONEY_DETAIL),
    ratio('net_per_fan', '用户人均净支付（元）', 'SUM(net_paid)', 'COUNT(*)', MONEY_DETAIL),
]
add_metrics(LTV_FANS, [
    *LTV_PER_FAN,
    ('fans', '新增企微用户', 'COUNT(*)', COUNT),
    ('buyers', '购买人数', 'COUNT(*) FILTER (WHERE purchase_count > 0)', COUNT),
    ('repeat_buyers', '多次购买人数', 'COUNT(*) FILTER (WHERE purchase_count >= 2)', COUNT),
    ('multi_product_buyers', '跨商品购买人数', 'COUNT(*) FILTER (WHERE product_count >= 2)', COUNT),
    ratio('multi_product_rate', '跨商品购买率', 'COUNT(*) FILTER (WHERE product_count >= 2)',
          'COUNT(*) FILTER (WHERE purchase_count > 0)'),
    total('net_paid', '累计净实付（元）', fmt=MONEY_DETAIL),
    total('platform_share', '累计平台分成（元）', fmt=MONEY_DETAIL),
])
add_metrics(LTV_AGES, [*LTV_PER_FAN])
add_metrics(LTV_ORDERS, [
    ('orders', '支付笔数', 'COUNT(*)', COUNT),
    ('buyers', '购买人数', 'COUNT(DISTINCT fan_ref)', COUNT),
    total('paid', '实付（元）', fmt=MONEY_DETAIL),
    total('refund', '退款（元）', fmt=MONEY_DETAIL),
    total('net_paid', '净实付（元）', fmt=MONEY_DETAIL),
    total('platform_share', '平台分成（元）', fmt=MONEY_DETAIL),
])
add_metrics(SETTLE, [
    ('orders', '订单数', 'COUNT(*)', COUNT),
    total('paid', '实付金额（元）', fmt=MONEY_DETAIL), total('refund', '退款金额（元）', fmt=MONEY_DETAIL),
    total('net_paid', '可分成净额（元）', fmt=MONEY_DETAIL),
    total('merchant_share', '商家分成（元）', fmt=MONEY_DETAIL),
    total('platform_share', '平台分成（元）', fmt=MONEY_DETAIL),
    total('settled_share', '平台已结算（元）', fmt=MONEY_DETAIL),
    total('pending_share', '平台待结算（元）', fmt=MONEY_DETAIL),
    total('unbilled_share', '平台待出账（元）', fmt=MONEY_DETAIL),
])
add_metrics(FINANCE_LEDGER, [
    total('sales_received', '商品销售收款（元）', fmt=MONEY_DETAIL, empty_zero=True),
    total('sales_refund', '销售退款（元）', fmt=MONEY_DETAIL, empty_zero=True),
    total('net_sales', '净销售收入（元）', fmt=MONEY_DETAIL, empty_zero=True),
    total('leads', '导粉量（人）'),
    ('lead_price', '内部结算单价（元/人）', 'MAX(lead_price)', MONEY_DETAIL),
    ('rate_order', '结算年级顺序', '7 - MAX(rate_rank)', COUNT),
    total('partner_share', '应结算（元）', 'settlement_due', MONEY_DETAIL, empty_zero=True),
    total('partner_settled', '已支付（元）', 'settlement_paid', MONEY_DETAIL, empty_zero=True),
    total('partner_payable', '待支付（元）', 'settlement_pending', MONEY_DETAIL, empty_zero=True),
    ('latest_posting', '最新入账时间', 'MAX(visit_date)', ''),
])
add_metrics(FINANCE_PROFIT, [
    total('revenue', '收入（元）', fmt=MONEY_DETAIL),
    total('internal_cost', '内部结算支出（元）', fmt=MONEY_DETAIL),
    total('merchant_cost', '合作商家分成（元）', fmt=MONEY_DETAIL),
    total('token_cost', 'Token 成本（元）', fmt=MONEY_DETAIL),
    total('platform_cost', '研发人员及机器成本（元）', fmt=MONEY_DETAIL),
    total('sales_people_cost', '商务销售及人工成本（元）', fmt=MONEY_DETAIL),
    total('net_profit', '净利（元）', fmt=MONEY_DETAIL),
])
add_metrics(FINANCE_RATES, [
    ('grade_order', '年级顺序', 'MIN(grade_rank)', COUNT),
])
add_metrics(FAN_VALUE, [
    total('fans', '新增企微用户', 'fan_count'),
    ('ai_reception', 'AI接待人数', "SUM(fan_count) FILTER (WHERE reception_mode = 'AI')", COUNT),
    ('buyers', '购买人数', 'COUNT(DISTINCT visitor_id) FILTER (WHERE paid_orders > 0)', COUNT),
    ratio('order_aov', '订单客单价（元）', 'SUM(paid)', 'SUM(paid_orders)', MONEY_DETAIL),
    ratio('purchase_rate', '购买转化率', "COUNT(*) FILTER (WHERE paid_orders > 0 AND operations_date_mode = 'outbound')",
          "SUM(fan_count) FILTER (WHERE operations_date_mode = 'outbound')"),
    ratio('repurchase_rate', '复购率', "COUNT(*) FILTER (WHERE paid_orders >= 2 AND operations_date_mode = 'outbound')",
          "COUNT(*) FILTER (WHERE paid_orders > 0 AND operations_date_mode = 'outbound')"),
    ratio('platform_share_per_fan', '单粉产值（元/人）', 'SUM(platform_share)', 'SUM(fan_count)', MONEY_DETAIL),
    total('overview_revenue', '累计 AI 收入（元）', 'ai_revenue', MONEY_DETAIL),
    ('overview_token_cost', 'Token 成本（元）', 'ROUND(SUM(ai_token_cost), 2)', MONEY_DETAIL),
    ratio('overview_gross_margin', '毛利率',
          'SUM(ai_revenue) - SUM(ai_token_cost)', 'SUM(ai_revenue)', '.2%'),
])
add_metrics(RECEPTION_COHORT, [
    *((key, label, expr, COUNT) for key, (label, expr) in COHORT_COUNTS.items()),
    total('first_orders', '支付日首购人数'),
    ('buyer_count', '支付人数', 'COUNT(DISTINCT visitor_id) FILTER (WHERE paid_orders > 0)', COUNT),
    total('paid_orders', '支付笔数'),
    total('paid', '实付（元）', fmt=MONEY_DETAIL),
    ('refund', '退款（元）', 'SUM(paid - net_paid)', MONEY_DETAIL),
    total('net_paid', 'AI 净收入（元）', fmt=MONEY_DETAIL),
])
add_metrics(FAN_PROFILE, [('fans', '企微用户数', 'COUNT(*)', COUNT)])
add_metrics(BOOKLN_PLATFORM, [
    ('latest_dau', '平台日活', 'ARG_MAX_NULL(dau, visit_date)', COUNT),
    ('latest_pv', '平台浏览量', 'ARG_MAX_NULL(pv, visit_date)', COUNT),
    ('latest_new', '平台新增 UV', 'ARG_MAX_NULL(new_uv, visit_date)', COUNT),
    ('latest_wow', '日活周同比', 'ARG_MAX_NULL(wow, visit_date)', PCT),
    ('channel_dau', '全平台最新日活', 'ARG_MAX_NULL(dau, visit_date)', COUNT),
    ('channel_pv', '全平台最新日 PV', 'ARG_MAX_NULL(pv, visit_date)', COUNT),
    ('channel_new', '全平台最新日新增 UV', 'ARG_MAX_NULL(new_uv, visit_date)', COUNT),
    total('dau', '日活'), total('new_uv', '新增 UV'),
])
add_metrics(BOOKLN_APPLICATION, [
    ('avg_dau', '日均活跃人数', 'AVG(dau)', COUNT), total('pv', '浏览量'),
    ('avg_new', '日均新增 UV', 'AVG(new_uv)', COUNT),
    ('days', '有日活记录天数', 'COUNT(dau)', COUNT),
])
add_metrics(CHANNEL_DAILY, [
    ('avg_dau', '日均日活', 'AVG(dau)', COUNT),
    total('pv', '累计浏览量（PV）'),
    ('avg_new', '日均新增 UV', 'AVG(new_uv)', COUNT),
    ('channel_count', '有大盘记录的渠道', 'COUNT(DISTINCT application) FILTER (WHERE dau IS NOT NULL OR pv IS NOT NULL OR new_uv IS NOT NULL)', COUNT),
    ('project_total', 'AI 项目新增企微用户' + (' · 预览' if PROJECT_PREVIEW else ''),
     'CASE WHEN COUNT(project_fans) = COUNT(*) THEN SUM(project_fans) END', COUNT),
    ('project_fans', '导给 AI 经营项目', 'CASE WHEN COUNT(project_fans) = COUNT(*) THEN SUM(project_fans) END', COUNT),
    ('project_pending', '导给 AI 经营项目', "MAX('待接入')", ''),
])
add_metrics(PROJECT_PROFILE, [total('fans', '企微用户数')])
add_metrics(BOOKLN_MONTHLY, [
    total('mau', '平台月活'),
    total('wecom_shown', '企微弹码人数'), total('oa_shown', '公众号弹码人数'),
    total('wecom_added', '企微导粉数'), total('oa_added', '公众号导粉数'),
    ratio('wecom_rate', '企微导粉率', 'SUM(wecom_added)', 'SUM(wecom_shown)'),
    ratio('oa_rate', '公众号导粉率', 'SUM(oa_added)', 'SUM(oa_shown)'),
])
add_metrics(BOOKLN_READERS, [('latest_readers', '读者数', 'ARG_MAX_NULL(readers, visit_date)', COUNT)])
VALID_PLACEMENT_RATE = 'shown_uv > 0 AND converted_uv BETWEEN 0 AND shown_uv'
add_metrics(BOOKLN_PLACEMENT, [
    total('shown_uv', '展示 UV'), total('converted_uv', '跳转 UV'),
    ratio('redirect_rate', '跳转率',
          f'SUM(converted_uv) FILTER (WHERE {VALID_PLACEMENT_RATE})',
          f'SUM(shown_uv) FILTER (WHERE {VALID_PLACEMENT_RATE})'),
])

CHARTS = {}
KPI_CARD_WIDTH = 3
KPI_CARD_HEIGHT = 14
PURCHASE_NOTE = '购买人数 ÷ 新增企微用户人数。'
REPURCHASE_NOTE = '支付至少两笔的人数 ÷ 购买人数。'
FAN_VALUE_NOTE = '平台分成 ÷ 新增企微用户人数。'
KPI_NOTES = {
    VISIT: {
        'visits': '去重后的访客人数。',
        'pageviews': '浏览次数合计，含重复浏览。',
        'avg_seconds': '有效停留总秒数 ÷ 有停留记录的访客人数。',
        'eligible': '符合导粉条件的访客人数。',
        'coverage': '可导粉人数 ÷ 访客人数。',
        'added': '观察期内确认新增的企微用户人数。',
        'conversion': '新增用户人数 ÷ 可导粉人数。只计已观察满 2 天的人。',
        'mature_eligible': '已观察满 2 天的可导粉人数。',
        'mature_added': '已观察满 2 天且已新增用户的人数。',
        'lost': '已观察满 2 天、确认未成功的可导粉人数。',
        'pending_match': '已观察满 2 天、添加结果待确认的人数。',
    },
    OVERVIEW_JOURNEY: {
        'visits': '所选归因范围内的去重访客人数。',
        'added': '所选访客在观察期内确认新增的企微用户人数。',
        'private_entries': '已加企微且在观察期内首次进入 AI 私域的人数。当前展示预览。',
    },
    OVERVIEW_FUNNEL: {
        'issued_copies': '所选日期内模拟出库的图书册数。',
        'first_scans': '经营日期统计首次扫码日。出库日期仅统计所选批次在观察期内的首次扫码。',
        'wecom_adds': '经营日期统计实际加企微日。出库日期仅统计所选批次在观察期内确认新增的企微用户。',
        'ai_receptions': '经营日期统计首次 AI 回复日。出库日期仅统计所选批次在观察期内的首次 AI 回复。',
    },
    ORDER: {
        'net_paid': '实付总额 − 退款总额。',
        'payers': '至少有一笔成功支付的去重人数。',
    },
    NURTURE: {
        'first_rate7': '7 天内首购人数 ÷ 已进入企微满 7 天的用户数。',
        'repeat_rate30': '30 天内复购人数 ÷ 同期首购人数。只计已进入企微满 30 天的用户。',
    },
    VALUE_ACTIVITY: {
        'fans': '在所选日期内新增的 AI 企微用户。选商品时分母为所选商品适用年级的新增用户，跨商品去重。',
        'first_buyers': '首次在企微或直播成交的用户，每个用户只计一次。',
        'first_rate': '首购人数 ÷ 新增 AI 企微人数。经营日期按成交日对比同期新增，进粉日期跟踪同一批人。',
        'repeat_buyers': '第二种不同商品首次成交的人数，同一用户只计一次。',
        'gmv': '企微与直播的成功支付金额。以附件日常价模拟成交。',
        'rebate_total': '逐笔汇总成功支付订单的模拟返点，按商品和用户年级确定每笔金额。',
        'value_per_fan': '企微与直播的返点收入合计 ÷ 所有符合范围的新增加企微用户，含未购买者。',
        'delete_rate': '删除人数 ÷ 新增 AI 企微人数，按进粉批次归集。',
        'open_rate': '主动开口人数 ÷ 新增 AI 企微人数，按进粉批次归集。',
        'click_rate': '点击购买链接人数 ÷ 收到购买链接人数，按链接推送日归集。',
        'wecom_rate': '通过企微购买链接成交人数 ÷ 点击购买链接人数，按链接推送日归集。',
        'wecom_gmv': '通过企微对话里的购买链接成交的金额，按实际支付日统计。',
        'wecom_rebate': '企微成交的商品返点收入。',
        'wecom_buyers': '在所选期间通过企微购买链接成功支付的去重人数。',
        'attendance_rate': '直播到课人数 ÷ 收到对应直播邀请人数，按直播场次日期归集。',
        'completion_rate': '直播完课人数 ÷ 直播到课人数。',
        'homework_rate': '完课后提交作业人数 ÷ 直播完课人数。',
        'live_rate': '直播成交人数 ÷ 直播到课人数。到课后可直接购买对应老师课程。',
        'live_gmv': '在老师直播中成交的课程金额。',
        'live_rebate': '直播成交的商品返点收入。',
        'live_buyers': '在所选期间于老师直播中成功支付的去重人数。',
    },
    LTV_FANS: {
        'share_per_fan': '观察期累计平台分成 ÷ 新增企微用户数，含未购买的用户。',
        'net_per_fan': '观察期累计净实付 ÷ 新增企微用户数，含未购买的用户。',
        'net_paid': '用户累计实付 − 观察期内已入账的退款。',
        'platform_share': '按每笔订单净实付与分成比例计算后汇总。',
        'fans': '所选归因范围内确认新增的企微用户数。',
        'buyers': '观察期内至少成功支付一笔的用户人数。',
        'repeat_buyers': '观察期内至少成功支付两笔的用户人数，同商品订单也计入。',
        'multi_product_buyers': '观察期内至少成功购买两种不同商品的用户人数。',
    },
    SETTLE: {
        'net_paid': '实付总额 − 退款总额。',
        'merchant_share': '可分成净额 − 平台分成。',
        'platform_share': '逐笔按净额 × 约定分成比例计算，保留到分后相加。',
        'settled_share': '已结算订单的平台分成合计。',
        'unbilled_share': '待出账订单的平台分成合计。',
        'pending_share': '待结算订单的平台分成合计。',
        'refund': '订单退款金额合计。',
    },
    FINANCE_LEDGER: {
        'sales_received': '书链客在所选自然日入账的商品销售收款。',
        'sales_refund': '按退款实际入账日统计。',
        'net_sales': '书链客商品销售收款减去已入账退款。',
        'partner_share': '书链客按确认新增的企微用户数乘以对应年级单价。',
        'partner_settled': '所选导粉日期范围内、截至样本日期已支付的结算金额。',
        'partner_payable': '所选导粉日期范围内、截至样本日期待支付的结算金额。',
    },
    FAN_VALUE: {
        'fans': '观察期内确认新增的企微用户人数。',
        'ai_reception': '归入 AI 接待的新增企微用户人数。接待类型为示例。',
        'buyers': '观察期内成功支付至少一笔订单的人数，跨课程去重。',
        'order_aov': '实付总额 ÷ 成功支付订单数。',
        'purchase_rate': PURCHASE_NOTE,
        'repurchase_rate': REPURCHASE_NOTE,
        'platform_share_per_fan': FAN_VALUE_NOTE,
        'overview_revenue': '经营日期按支付日及退款入账日统计。出库日期统计该批图书对应用户在观察周期内的订单净实付。',
        'overview_token_cost': '演示数据：按 AI 收入的 2% 生成 Token 成本。',
        'overview_gross_margin': '演示数据：（累计 AI 收入 − Token 成本）÷ 累计 AI 收入。',
    },
    BOOKLN_PLATFORM: {
        'channel_dau': '所选日期内，书链全平台最新一日的日活。',
        'channel_pv': '所选日期内，书链全平台最新一日的浏览次数。',
        'channel_new': '所选日期内，书链全平台最新一日的新增 UV。',
        'latest_dau': '所选日期内最新一日的全平台日活，直接取源表全平台汇总。',
        'latest_pv': '所选日期内最新一日的全平台浏览量。',
        'latest_new': '所选日期内最新一日的全平台新增 UV。',
        'latest_wow': '所选日期内最新一日与上周同日的日活变化，直接取源表。',
    },
    CHANNEL_DAILY: {
        'channel_count': '所选日期和渠道中，至少有一项大盘指标的渠道数。',
        'project_total': '所选日期和渠道内首次确认新增的企微用户人数。',
    },
    BOOKLN_MONTHLY: {
        'wecom_added': '所选月份的书链企微导粉数合计。跨月人数可能重复。',
        'oa_added': '所选月份的书链公众号导粉数合计。跨月人数可能重复。',
        'wecom_rate': '所选月份企微导粉数之和 ÷ 企微弹码人数之和。',
        'oa_rate': '所选月份公众号导粉数之和 ÷ 公众号弹码人数之和。',
    },
}


def chart(key, title, table, viz_type, **controls):
    CHARTS[key] = (title, table, viz_type, controls)
    return key


def kpi(key, fact, metric):
    label, _, fmt = METRICS[fact][metric]
    return chart(key, label, fact, 'big_number_total', metric=metric,
                 y_axis_format=fmt, header_font_size=.29, operations_metric_note=KPI_NOTES[fact][metric])


def table(key, title, fact, groups, metrics, sort=None, *, emit=False, filters=None, note=None,
          page_length=TABLE_PAGE_LENGTH):
    formatting = {METRICS[fact][m][0]: {'d3NumberFormat': METRICS[fact][m][2]} for m in metrics}
    grade_order = 'grade' in groups
    if grade_order:
        metrics = [*metrics, 'grade_order']
        order_label = METRICS[fact]['grade_order'][0]
        formatting.update({order_label: {'visible': False}, 'grade_order': {'visible': False}})
        sort = 'grade_order'
    return chart(key, title, fact, 'table', query_mode='aggregate', groupby=groups, metrics=metrics,
                 timeseries_limit_metric=sort or metrics[0], order_desc=not grade_order,
                 row_limit=1000, page_length=page_length,
                 table_timestamp_format='%Y-%m-%d',
                 include_search=False, show_cell_bars=False, column_config=formatting,
                 emit_filter=emit, adhoc_filters=filters or [],
                 **({'operations_grade_order': GRADES} if grade_order else {}),
                 **({'operations_metric_note': note} if note else {}))


def reception_cohort():
    return chart(
        'overview_reception_cohort', '转化明细', RECEPTION_COHORT, 'table',
        query_mode='aggregate', groupby=[DATE_MODE_COLUMN, 'cohort_day', 'reception_mode', 'observed_age', 'purchase_age'],
        metrics=list(COHORT_COUNTS), adhoc_filters=[where('purchase_seq', [-1], operator='NOT IN')],
        timeseries_limit_metric='cohort_fans', order_desc=True, row_limit=50000,
        operations_cohort_matrix=True, page_length=COHORT_PAGE_LENGTH,
        include_search=False, show_cell_bars=False, emit_filter=False,
        operations_metric_note=(
            '按进粉日、周或月分组，周期随顶部日期范围切换，也可手动选择。经营日期筛选进粉用户，出库日期筛选对应批次。D0 为进粉当天，D1 为次日。\n'
            '首笔支付计首购，第二笔计复购（含同商品），每人各计一次。买 3 次计 1 人首购、1 人复购、3 笔成交，笔数可超过进粉人数。\n'
            '当期只计本期，累计从 D0 算到本期末，累计列不能相加。合计覆盖整个已观察时段。\n'
            '首购率按进粉人数计算。复购占比按本组首购总人数计算，累计复购率按截至本期的首购人数计算。— 表示尚未观察到或分母为零。'
        ),
    )


def bars(key, title, fact, x, metrics, *, emit=False, fmt=COUNT, orientation='horizontal', stacked=False, note=None):
    by_category = orientation == 'vertical'
    return chart(key, title, fact, 'echarts_timeseries_bar', x_axis=x, groupby=[],
                 metrics=metrics, emit_filter=emit, show_legend=len(metrics) > 1, orientation=orientation,
                 rich_tooltip=True, y_axis_format=fmt, x_axis_sort=x if by_category else metrics[0],
                 x_axis_sort_asc=True, row_limit=1000 if by_category else 100,
                 **({'order_desc': False} if by_category else {}),
                 **({'stack': 'Stack'} if stacked else {}),
                 **({'operations_metric_note': note} if note else {}),
                 **({'operations_y_order': GRADES} if x == 'grade' else {}))


def trend(key, title, fact, x, metrics, *, fmt=COUNT, series=None, area=False):
    temporal = x in TIME_FIELDS
    controls = {
        'x_axis': x, 'granularity_sqla': 'visit_date',
        'groupby': series or [], 'metrics': metrics,
        'show_legend': bool(series or len(metrics) > 1),
        'markerEnabled': False, 'y_axis_format': fmt, 'rich_tooltip': True,
        'row_limit': 10000 if series else 1000,
    }
    if temporal:
        controls.update(time_grain_sqla='P1D', x_axis_time_format='%m-%d', tooltipTimeFormat='%Y-%m-%d')
    else:
        controls.update(x_axis_sort=x, x_axis_sort_asc=True, order_desc=False)
    if area:
        controls.update(opacity=.35)
    return chart(key, title, fact, 'echarts_area' if area else 'echarts_timeseries_line', **controls)


def donut(key, title, fact, dimension, metric, *, fmt=COUNT, emit=False, filters=None):
    return chart(key, title, fact, 'pie', groupby=[dimension], metric=metric,
                 donut=True, outerRadius=75, innerRadius=44, show_legend=True,
                 show_labels=True, labels_outside=False, label_type='percent',
                 show_labels_threshold=5, number_format=fmt, sort_by_metric=True,
                 emit_filter=emit, adhoc_filters=filters or [], row_limit=30)


def heatmap(key, title, fact, x, y, metric, *, filters=None, fmt=COUNT, note=None, x_order=None):
    axis_order = {'grade': GRADES, 'education_stage': EDUCATION_STAGES}.get(y)
    return chart(key, title, fact, 'heatmap_v2', groupby=y, x_axis=x, metric=metric,
                 operations_tooltip_metric=METRICS[fact][metric][0],
                 normalize_across='heatmap', linear_color_scheme='superset_seq_1', show_values=True,
                 show_percentage=False, show_legend=True, sort_x_axis='alpha_asc',
                 sort_y_axis='alpha_asc', y_axis_format=fmt, adhoc_filters=filters or [],
                 **({'operations_metric_note': note} if note else {}),
                 **({'operations_x_order': x_order} if x_order else {}),
                 row_limit=200, **({'operations_y_order': axis_order} if axis_order else {}))


def where(column, values, operator='IN'):
    return {'clause': 'WHERE', 'comparator': list(values), 'expressionType': 'SIMPLE',
            'operator': operator, 'subject': column}


VALUE_CHANNELS = [where('sale_channel', ['企微', '直播'])]
VALUE_PAYMENTS = [*VALUE_CHANNELS, where('event', ['pay'])]
VALUE_CATALOG = [where('product_type', ['在线课程', '图书', '学习应用订阅'])]
COURSE_LIVE = [where('sale_channel', ['直播']), where('product_type', ['在线课程'])]


def value_indicators(group, title, *, note=None):
    merged = group == 'wecom_summary'
    return chart('value_chart_' + group, title, VALUE_VISUALS, 'echarts_timeseries_bar',
                 x_axis='indicator', groupby=[], orientation='horizontal',
                 metrics=['visual_rate', 'visual_count', 'visual_base'] if merged else ['visual_rate'],
                 show_value=True, show_legend=False, rich_tooltip=True, y_axis_format=PCT,
                 row_limit=20, operations_value_plot='conversion' if merged else 'live_rates', **({
                     'operations_value_calculations': WECOM_CALCULATIONS,
                 } if merged else {}),
                 adhoc_filters=[where('chart_set', [group])], operations_y_order=visual_labels(group),
                 operations_metric_note=note)


def value_channel_bars(key, title, dimension, metrics, *, fmt=MONEY_DETAIL, by_channel=False, note=None):
    return chart(key, title, VALUE_ACTIVITY, 'echarts_timeseries_bar',
                 x_axis=dimension, groupby=['sale_channel'] if by_channel else [], metrics=metrics,
                 orientation='horizontal', **({'stack': 'Stack'} if by_channel else {}),
                 show_value=not by_channel, show_legend=by_channel or len(metrics) > 1,
                 rich_tooltip=True, y_axis_format=fmt, row_limit=40, x_axis_sort='sum' if by_channel else metrics[0],
                 x_axis_sort_asc=by_channel,
                 adhoc_filters=[*VALUE_PAYMENTS, *VALUE_CATALOG] if by_channel else VALUE_PAYMENTS,
                 operations_metric_note=note)


def value_funnel(key, title, fact, stages, *, note, style=None):
    return chart(key, title, fact, 'funnel', groupby=['indicator'], metric='visual_count',
                 percent_calculation_type='prev_step', sort_by_metric=True, show_labels=True,
                 show_legend=False, show_tooltip_labels=True, label_type=5, tooltip_label_type=5,
                 number_format=COUNT, row_limit=10,
                 operations_value_funnel_steps=stages, operations_value_funnel_style=style,
                 operations_metric_note=note)

def cell(key, width=12, height=28):
    return (key, width, height)


def numbers(*keys):
    return [cell(key, KPI_CARD_WIDTH, KPI_CARD_HEIGHT) for key in keys]


def profile_chart(key, title, groups, kind, labels, note, *, emit=False, fact=FAN_PROFILE, filters=None):
    chart_key = table(key, title, fact, groups, ['fans'], note=note, emit=emit, filters=filters)
    CHARTS[chart_key][3]['operations_profile'] = {'kind': kind, 'labels': labels}
    return chart_key


PROFILE_ROWS = [
    [cell(profile_chart('profile_region_map', '企微用户地域分布（示例）', ['province_code'], 'map',
                        dict(PROFILE_PROVINCES),
                        '颜色越深，人数越多。点击省份筛选画像，再点恢复全国。地域数据为示例。',
                        emit=True), 8, 62),
     cell(table('profile_provinces', '省份人数（示例）', FAN_PROFILE, ['province'], ['fans']), 4, 62)],
    [cell(profile_chart('profile_grades', '企微用户年级分布（示例）', ['grade'], 'grade', GRADES,
                        '按幼儿园、小学、初中、高中排序。无记录的年级显示 0，未知排在最后。'), 7, 66),
     cell(donut('profile_subjects', '企微用户学科分布（示例）', FAN_PROFILE, 'subject', 'fans', emit=True), 5, 66)],
]


LOSS_OUTCOMES = ['入口未触达', '触达未发起', '发起后未成功', '发起后结果待核实', '观察中']
JOURNEY_METRICS = ['visits', 'added', 'private_entries', 'wecom_rate', 'private_rate']
JOURNEY_NOTE = '按同一批用户计算转化率。经营日期模式下，转化率只统计同日内发生的转化。出库日期模式下，跟踪到观察期结束。'


SALES_EVENTS = [where('event_kind', ['销售'])]
LEAD_EVENTS = [where('event_kind', ['确认新增企微'])]
FINANCE_PROFIT_COLUMNS = [
    'revenue', 'internal_cost', 'merchant_cost', 'token_cost', 'platform_cost',
    'sales_people_cost', 'net_profit',
]
FINANCE_SALES_CHARTS = {
    'finance_net', 'finance_received', 'finance_refund',
    'finance_revenue_waterfall', 'finance_category', 'finance_products',
}
FINANCE_SETTLEMENT_CHARTS = {
    'finance_partner_due', 'finance_partner_paid', 'finance_partner_payable',
    'finance_sources', 'finance_bills',
}


def finance_profit_table():
    key = table('finance_profit_month', '收入与净利', FINANCE_PROFIT, ['finance_day', 'entity', 'finance_grain'],
                FINANCE_PROFIT_COLUMNS, page_length=12,
                note='事业部选全部时显示公司合并。年度预算按自然日与商家分摊，年级按结算金额分摊，'
                     '商品类型按净销售额权重分摊。公司合并口径抵销内部结算。')
    CHARTS[key][3].update(operations_finance_profit=True, row_limit=50000)
    return key


PAGES = [
    ('yunti-ops-overview', '经营总览', VISIT, [
        numbers(*(kpi('overview_book_' + field, OVERVIEW_FUNNEL, field) for field, _, _ in BOOK_JOURNEY_STAGES)),
        numbers(kpi('overview_finance_revenue', FAN_VALUE, 'overview_revenue'),
                kpi('overview_finance_per_fan', FAN_VALUE, 'platform_share_per_fan'),
                kpi('overview_finance_tokens', FAN_VALUE, 'overview_token_cost'),
                kpi('overview_finance_margin', FAN_VALUE, 'overview_gross_margin')),
        [cell(chart('overview_journey_funnel', '图书流量转化漏斗', OVERVIEW_FUNNEL, 'funnel',
                    groupby=['stage'], metric='people', percent_calculation_type='prev_step', sort_by_metric=True,
                    show_labels=True, label_line=True, label_type=5, show_legend=False,
                    show_tooltip_labels=True, tooltip_label_type=5, number_format=COUNT, gap=7, row_limit=100,
                    operations_book_funnel=True, operations_metric_note='经营日期按各阶段的实际发生日期计数。'
                    '出库日期跟踪同一模拟出库批次，百分比表示对上一阶段的转化率。'), 6, 47),
         cell(chart('overview_journey_week', '各场景企微进入智能私域率', OVERVIEW_JOURNEY, 'heatmap_v2',
                    x_axis='journey_day', groupby='scene', metric='private_rate', granularity_sqla='visit_date',
                    sort_x_axis='alpha_asc', sort_y_axis='alpha_asc', normalize_across='heatmap',
                    linear_color_scheme='superset_seq_1', show_values=False, show_legend=True,
                    y_axis_format=PCT, row_limit=10000, operations_value_plot='journey',
                    operations_metric_note='按场景汇总本期同批进入智能私域人数，除以本期新增企微人数。'
                                           '31 天以内按日，32 至 120 天按周，更长按月。周一为每周起点。'
                                           '悬停查看人数和转化率。' + JOURNEY_NOTE), 6, 47)],
        [cell(table('overview_journey_scenes', '引流图书转化明细', OVERVIEW_JOURNEY, ['lead_product', 'merchant'],
                    JOURNEY_METRICS, 'visits', emit=True, page_length=8,
                    filters=[where('lead_product', [], operator='IS NOT NULL')],
                    note='按商家和引流图书汇总。访客加企微率＝同批新增企微人数 ÷ 访客人数。'
                         '企微进入智能私域率＝同批进入人数 ÷ 新增企微人数。' + JOURNEY_NOTE), 12, 46)],
        [cell(table('overview_journey_products', '在售商品成交明细', OVERVIEW_SALES, ['product', 'product_type'],
                    OVERVIEW_SALES_METRICS, 'gmv', page_length=8,
                    note='商品与产值明细共用目录。成交人数按商品去重，成交额为企微和直播的成交金额合计。'
                         '经营日期按支付日计，出库日期只归集可追溯到相应出库批次和观察期的成交。'), 12, 46)],
        [cell(reception_cohort(), 12, 85)],
    ]),
    ('yunti-ops-traffic', '流量构成', VISIT, [
        numbers(kpi('traffic_uv', VISIT, 'visits'), kpi('traffic_pv', VISIT, 'pageviews'),
                kpi('traffic_time', VISIT, 'avg_seconds'), kpi('traffic_known', VISIT, 'eligible')),
        [cell(trend('traffic_trend', '访客趋势 · 按场景', VISIT, 'visit_date', ['visits'], series=['scene']), 8, 36),
         cell(donut('traffic_share', '场景流量占比', VISIT, 'scene', 'visits', emit=True), 4, 36)],
        [cell(chart('traffic_merchant', '商家访客构成', VISIT, 'treemap_v2',
                    groupby=['merchant'], metric='visits', label_type='key_value',
                    show_labels=True, show_upper_labels=False, emit_filter=True, number_format=COUNT,
                    row_limit=30), 6, 36),
         cell(heatmap('traffic_grade', '学科 × 年级 · 访客人数', VISIT, 'subject', 'grade', 'visits'), 6, 36)],
        [cell(bars('traffic_added_grade', '新增用户来源年级', VISIT, 'grade', ['added'], emit=True), 5, 37),
         cell(table('traffic_added_profile', '新增用户画像 · 来源学科与年级', VISIT, ['subject','grade'],
                    ['added','eligible','conversion'], 'added'), 7, 37)],
        [cell(table('traffic_content', '商家与商品明细', VISIT, ['merchant','book','subject','grade'],
                    ['visits','pageviews','avg_seconds','eligible','coverage']), 12, 48)],
    ]),
    ('yunti-ops-funnel', '导粉诊断', VISIT, [
        numbers(kpi('funnel_eligible', VISIT, 'mature_eligible'), kpi('funnel_added', VISIT, 'mature_added'),
                kpi('funnel_lost', VISIT, 'lost'), kpi('funnel_pending', VISIT, 'pending_match')),
        [cell(chart('funnel_steps', '企微导粉漏斗 · 成熟批次', FUNNEL, 'funnel', groupby=['stage'],
                    metric='reached', percent_calculation_type='first_step', sort_by_metric=True,
                    show_labels=True, show_legend=False, show_tooltip_labels=True, tooltip_label_type=5,
                    number_format=COUNT, row_limit=10), 6, 44),
         cell(heatmap('funnel_loss', '未完成与待核实 · 场景 × 阶段', VISIT, 'scene', 'outcome',
                      'records', filters=[where('outcome', LOSS_OUTCOMES)]), 6, 44)],
        [cell(table('funnel_compare', '各场景阶段转化率', VISIT, ['scene'],
                    ['mature_eligible','reach_rate','intent_rate','success_rate','conversion','lost','pending_match'],
                    'lost', emit=True), 12, 36)],
        [cell(donut('funnel_eligibility', '可导粉资格构成', VISIT, 'eligibility', 'records'), 5, 40),
         cell(table('funnel_drill', '排查明细 · 场景 / 商家 / 商品', VISIT,
                    ['scene','merchant','book'], ['mature_eligible','conversion','lost','pending_match','observing'],
                    'lost'), 7, 40)],
        *PROFILE_ROWS,
    ]),
    ('yunti-ops-payment', '产值明细', VALUE_ACTIVITY, [
        [cell(chart('value_monthly_rebate', '单粉产值', VALUE_ACTIVITY, 'echarts_area',
                    x_axis='income_period', groupby=[], metrics=['value_per_fan', 'rebate_total', 'fans'], show_legend=False,
                    operations_value_plot='per_fan', y_axis_format=MONEY_DETAIL, row_limit=1000,
                    operations_metric_note='平均单粉产值＝所选范围内的总返点收入 ÷ 新增 AI 企微人数。'), 6, 45),
         cell(chart('value_income', '返点收入趋势', VALUE_ACTIVITY, 'echarts_timeseries_bar',
                    x_axis='income_period', groupby=[], metrics=['rebate_total'], show_legend=False,
                    x_axis_sort='income_period', x_axis_sort_asc=True, order_desc=False,
                    operations_value_plot='income', y_axis_format=MONEY_DETAIL, row_limit=1000,
                    operations_metric_note='经营日期按支付日归集返点，进粉日期按新增用户归集观察期内的返点。每周从周一开始，只统计所选日期范围。'), 6, 45)],
        [cell(value_indicators('wecom_summary', '企微用户与转化',
                               note='首购和复购跨渠道去重。首购、删除、开口以新增企微人数为分母，复购以首购人数为分母。'
                                    '链接点击以收到链接的人数为分母，企微购买以点击人数为分母。'
                                    '经营日期按各项事件的统计日期计算，区间人数可能来自不同进粉批次。'), 6, 53),
         cell(chart('value_channel_amounts', '企微与直播成交对比', VALUE_ACTIVITY, 'echarts_timeseries_bar',
                    x_axis='sale_channel', groupby=[], metrics=['gmv', 'rebate_total', 'buyers'],
                    orientation='horizontal', adhoc_filters=VALUE_PAYMENTS, row_limit=10,
                    operations_value_plot='channels', y_axis_format=MONEY_DETAIL,
                    operations_metric_note='企微按体验价成交，模拟的每笔推广返点高于体验价。' +
                    ('' if BAWAN else '直播按正价成交，返点低于成交价。') +
                    '成交人数按渠道去重。'), 6, 53)],
        [cell(table('value_sources', '商家与引流商品转化产值', VALUE_ACTIVITY, ['merchant', 'lead_product'],
                    [key for key in SOURCE_COLUMNS if not BAWAN or not key.startswith('live_')],
                    'rebate_total', page_length=10,
                    note='按进粉时的商家和引流商品归属。' +
                         ('企微与直播的返点相加，购买人数跨渠道去重。' if not BAWAN else '') +
                         '单粉产值＝返点收入 ÷ 新增 AI 企微人数，含未成交用户。'), 12, 51)],
        [cell(value_funnel('value_wecom_funnel', '企微留存与购买漏斗', VALUE_WECOM_FUNNEL, WECOM_STAGES,
                           note='按新增企微批次统计。留存指观察截止时未删除，之后两步只统计该批留存用户。'
                                '各层宽度表示流程顺序。', style='wecom'), 6, 54),
         cell(value_funnel('value_live_funnel', '直播转化漏斗', VALUE_LIVE_FUNNEL, LIVE_STAGES,
                           note=LIVE_FUNNEL_NOTE, style='live'), 6, 54)],
        [cell(value_indicators('live_rates', '老师直播转化率',
                               note='到课率以受邀人数为分母。完课和成交各以到课人数为分母。作业提交率以完课人数为分母。'), 4, 51),
         cell(heatmap('value_live_heatmap', '课程直播转化对比', VALUE_VISUALS, 'indicator', 'product', 'visual_rate',
                      filters=[where('chart_set', ['live_rates']), *COURSE_LIVE],
                      x_order=visual_labels('live_rates'),
                      fmt=PCT, note='颜色越深表示转化率越高。各列分母以老师直播转化率的定义为准。'), 8, 51)],
        [cell(chart('value_channel_product_flow', '成交金额流向 · 渠道到商品类型', VALUE_ACTIVITY, 'sankey_v2',
                    source='sale_channel', target='product_type', metric='gmv', number_format=MONEY_DETAIL,
                    adhoc_filters=[*VALUE_PAYMENTS, *VALUE_CATALOG], row_limit=20,
                    operations_value_flow=True,
                    operations_metric_note='连线宽度表示该渠道的该类商品成交金额。直播带货可同时销售课程、图书和学习应用订阅。'), 12, 43)],
        [cell(value_channel_bars('value_product_sales_chart', '商品成交额排行', 'product', ['gmv'],
                                 by_channel=True), 6, 51),
         cell(value_channel_bars('value_product_income_chart', '商品返点收入排行', 'product', ['rebate_total'],
                                 by_channel=True), 6, 51)],
        [cell(trend('value_retention_curve', '企微留存与累计购买率', VALUE_LIFECYCLE, 'age',
                    ['retention', 'first_curve', 'repeat_curve'], fmt=PCT), 6, 47),
         cell(chart('value_purchase_delay', '首购与复购耗时分布', VALUE_PURCHASE_DELAYS, 'box_plot',
                    columns=['fan_id'], groupby=['stage'], metrics=['purchase_days'], row_limit=100000,
                    whiskerOptions='Min/max (no outliers)', number_format=COUNT, operations_value_box=True,
                    operations_metric_note='从加企微到首购或购买第二种不同商品的天数。箱体标出中位数与中间 50%，两端为最短和最长耗时。'), 6, 47)],
        [cell(table('value_live_detail', '直播转化明细', VALUE_ACTIVITY, ['teacher', 'product'], LIVE_COLUMNS,
                    'live_gmv', filters=COURSE_LIVE, page_length=6), 12, 44)],
        [cell(table('value_products_detail', '商品售卖统计', VALUE_ACTIVITY,
                    ['product_type', 'product', 'teacher', 'product_grades'], PRODUCT_COLUMNS, 'gmv',
                    filters=VALUE_CATALOG, page_length=8,
                    note='商品名称及日常价来自产品目录。适用年级依据商品说明及演示配置，平均每笔返点为商品返点合计除以成交笔数。'), 12, 50)],
        [cell(table('value_monthly_details', '月度转化与单粉产值', VALUE_ACTIVITY, ['value_month'], MONTH_COLUMNS,
                    'latest_value_month', page_length=8), 12, 43)],
        [cell(table('value_lifecycle_details', '生命周期明细', VALUE_LIFECYCLE, ['age'],
                    list(LIFE_METRICS), 'lifecycle_order', page_length=11,
                    note='各点仅统计已达到对应天数的用户。首购为第一笔订单，复购为第二种不同商品。'), 12, 49)],
    ]),
    ('yunti-ops-settlement', '分成结算', FINANCE_LEDGER, [
        numbers(kpi('finance_net', FINANCE_LEDGER, 'net_sales'),
                kpi('finance_received', FINANCE_LEDGER, 'sales_received'),
                kpi('finance_refund', FINANCE_LEDGER, 'sales_refund')),
        numbers(kpi('finance_partner_due', FINANCE_LEDGER, 'partner_share'),
                kpi('finance_partner_paid', FINANCE_LEDGER, 'partner_settled'),
                kpi('finance_partner_payable', FINANCE_LEDGER, 'partner_payable')),
        [cell(finance_profit_table(), 12, 60)],
        [cell(bars('finance_revenue_waterfall', '销售收入与退款', FINANCE_LEDGER, 'finance_day',
                    ['sales_received', 'sales_refund', 'net_sales'], fmt=MONEY_DETAIL, orientation='vertical',
                    note='按实际入账日汇总，净销售收入等于销售收款减退款。31 天以内按日，32 至 120 天按周，更长按月。每周从周一开始，首尾只计所选日期。'), 7, 41),
         cell(bars('finance_category', '书链客核心商品收入', FINANCE_LEDGER, 'sold_category', ['net_sales'],
                   fmt=MONEY_DETAIL), 5, 41)],
        [cell(table('finance_products', '核心商品收入明细', FINANCE_LEDGER,
                    ['sold_category', 'sold_product', 'grade', 'business_unit', 'merchant'],
                    ['sales_received', 'sales_refund', 'net_sales'], filters=SALES_EVENTS, page_length=9), 12, 54)],
        [cell(table('finance_bills', '书链客对事业部按年级结算', FINANCE_LEDGER,
                    ['finance_month', 'source_business_unit', 'rate_band', 'finance_status', 'finance_paid_day'],
                    ['leads', 'lead_price', 'partner_share', 'partner_settled', 'partner_payable'],
                    'latest_posting', filters=LEAD_EVENTS, page_length=12,
                    note='按导粉月份、事业部和结算年级汇总。应结算金额＝确认新增企微人数 × 对应年级单价。'
                         '上方年级筛选可继续细分到具体年级。付款日及状态采用演示账期。'), 12, 58)],
        [cell(table('finance_sources', '月度商家导粉与内部结算', FINANCE_LEDGER,
                    ['finance_month', 'source_business_unit', 'merchant'],
                    ['leads', 'partner_share', 'partner_settled', 'partner_payable'],
                    'latest_posting', filters=LEAD_EVENTS, page_length=10,
                    note='按确认新增企微的自然日归月。已支付和待支付为样本截至日状态。'), 12, 54)],
    ]),
]

CHARTS['finance_revenue_waterfall'][3].update(operations_value_plot='sales', row_limit=10000,
                                             granularity_sqla='visit_date')
for finance_chart in ('finance_revenue_waterfall', 'finance_category'):
    CHARTS[finance_chart][3]['adhoc_filters'] = SALES_EVENTS

BOOKLN_FUNNEL_NOTE = '同渠道导粉数 ÷ 弹码人数。跨月按总人数计算，当前月可能尚未结束。'
BOOKLN_PLACEMENT_NOTE = '跳转率＝跳转 UV ÷ 展示 UV。比率剔除展示为零或跳转数超过展示数的记录。'
BOOKLN_PLACEMENT_NOTE += '跨天或广告计划相加时，用户可能重复。'


def has_profile_label(column):
    return [where(column, ['', UNLABELLED], operator='NOT IN')]


CHANNEL_PROFILE_ROWS = [
    [cell(profile_chart('channel_region_map', '地域分布', ['province_code'], 'map',
                        dict(PROFILE_PROVINCES), '点击省份查看该省画像，再点一次恢复全国。',
                        emit=True, fact=PROJECT_PROFILE, filters=has_profile_label('province_code')), 8, 62),
     cell(table('channel_provinces', '省份人数', PROJECT_PROFILE, ['province'], ['fans'],
                filters=has_profile_label('province')), 4, 62)],
    [cell(profile_chart('channel_grades', '年级分布', ['grade'], 'grade', GRADES[:-1],
                        '按幼儿园、小学、初中、高中顺序展示。', fact=PROJECT_PROFILE,
                        filters=has_profile_label('grade')), 7, 66),
     cell(donut('channel_subjects', '学科分布', PROJECT_PROFILE, 'subject', 'fans',
                filters=has_profile_label('subject')), 5, 66)],
]


BOOKLN_PAGES = [
    (CHANNELS_SLUG, '流量分析', BOOKLN_PLATFORM, [
        numbers(kpi('channel_platform_dau', BOOKLN_PLATFORM, 'channel_dau'),
                kpi('channel_platform_pv', BOOKLN_PLATFORM, 'channel_pv'),
                kpi('channel_platform_new', BOOKLN_PLATFORM, 'channel_new'),
                kpi('channel_project_fans', CHANNEL_DAILY, 'project_total' if PROJECT_RANGE else 'channel_count')),
        [cell(chart('bookln_daily', '全平台活跃人数趋势', BOOKLN_PLATFORM, 'echarts_area',
                    x_axis='traffic_day', granularity_sqla='visit_date', groupby=[], metrics=['dau'],
                    x_axis_sort='traffic_day', x_axis_sort_asc=True, order_desc=False, row_limit=10000,
                    operations_value_plot='traffic', show_legend=False, rich_tooltip=True, y_axis_format=COUNT,
                    operations_metric_note='31 天以内按日，32 至 120 天按周，更长按月。周一为每周起点。'
                                           '周、月展示所选范围内有数据日期的日均活跃人数。可在右上角切换周期。'), 7, 44),
         cell(chart('channel_daily_rank', '渠道活跃人数排行', CHANNEL_DAILY, 'echarts_timeseries_bar',
                    x_axis='traffic_day', granularity_sqla='visit_date', groupby=['application'], metrics=['avg_dau'],
                    x_axis_sort='traffic_day', x_axis_sort_asc=True, order_desc=False, row_limit=50000,
                    operations_value_plot='channel_rank', show_legend=False, y_axis_format=COUNT,
                    operations_metric_note='按顶部统计日期范围内各渠道有记录的天数计算平均活跃人数。悬停查看分日、周或月的均值，最多显示最近六期。'), 5, 44)],
        [cell(table('channel_comparison',
                    '各渠道大盘与 AI 项目导粉预览' if PROJECT_PREVIEW else '各渠道大盘与 AI 项目导粉',
                    CHANNEL_DAILY, ['application'],
                    ['avg_dau', 'pv', 'avg_new', 'project_fans' if PROJECT_RANGE else 'project_pending'],
                    'project_fans' if PROJECT_RANGE else 'avg_dau', emit=True,
                    note='日均指标按渠道有记录的天数计算。累计浏览量包含重复浏览。'
                         'AI 项目导粉按首次确认新增的企微用户去重，所选日期全部覆盖才显示人数。'
                         '点击表内渠道名称联动下方画像。'), 12, 43)],
        *(CHANNEL_PROFILE_ROWS if PROJECT_RANGE else []),
    ]),
    ('yunti-ops-funnel', '导粉诊断', BOOKLN_MONTHLY, [
        numbers(kpi('bookln_wecom_added', BOOKLN_MONTHLY, 'wecom_added'),
                kpi('bookln_wecom_rate', BOOKLN_MONTHLY, 'wecom_rate'),
                kpi('bookln_oa_added', BOOKLN_MONTHLY, 'oa_added'),
                kpi('bookln_oa_rate', BOOKLN_MONTHLY, 'oa_rate')),
        [cell(trend('bookln_lead_volume', '企微与公众号导粉量 · 按月', BOOKLN_MONTHLY, 'stat_month',
                    ['wecom_added', 'oa_added']), 6, 42),
         cell(trend('bookln_lead_rate', '企微与公众号导粉率 · 按月', BOOKLN_MONTHLY, 'stat_month',
                    ['wecom_rate', 'oa_rate'], fmt=PCT), 6, 42)],
        [cell(table('bookln_lead_table', '弹码与导粉明细', BOOKLN_MONTHLY, ['stat_month'],
                    ['wecom_shown', 'wecom_added', 'wecom_rate', 'oa_shown', 'oa_added', 'oa_rate'],
                    'wecom_added', note=BOOKLN_FUNNEL_NOTE), 12, 47)],
        [cell(trend('bookln_ad_daily', '广告位跳转趋势 · 按投放日', BOOKLN_PLACEMENT, 'visit_date',
                    ['converted_uv'], series=['ad_target'], area=True), 7, 43),
         cell(bars('bookln_ad_positions', '广告位跳转 UV', BOOKLN_PLACEMENT, 'placement', ['converted_uv'],
                   emit=True), 5, 43)],
        [cell(table('bookln_ad_detail', '广告位投放明细', BOOKLN_PLACEMENT, ['ad_target', 'placement', 'plan_id'],
                    ['shown_uv', 'converted_uv', 'redirect_rate'], 'converted_uv',
                    note=BOOKLN_PLACEMENT_NOTE), 12, 42)],
        *PROFILE_ROWS,
    ]),
]
BOOKLN_FILTERS = {
    CHANNELS_SLUG: [
        ('visit_date', '统计日期', CHANNEL_DAILY),
        ('application', '渠道', CHANNEL_DAILY),
    ],
    'yunti-ops-funnel': [
        ('visit_date', '统计月份', BOOKLN_MONTHLY),
        ('ad_target', '投放目标', BOOKLN_PLACEMENT),
    ],
}
if BOOKLN_DATABASE.exists():
    source_pages = {page[0]: page for page in BOOKLN_PAGES}
    PAGES = [source_pages.get(page[0], page) for page in PAGES]

if BAWAN:
    # Keep native exports and drill-downs on the same team as the visible charts.
    VIRTUAL_DATASET_SQL = {key: sql.replace('书链客', '八腕智能') for key, sql in VIRTUAL_DATASET_SQL.items()}
    FACTS = {key: text.replace('书链客', '八腕智能').replace('企微、直播', '企微') for key, text in FACTS.items()}
    for key, (title, fact, kind, controls) in CHARTS.items():
        if controls.get('operations_metric_note'):
            controls['operations_metric_note'] = (controls['operations_metric_note'].replace('书链客', '八腕智能')
                .replace('企微和直播', '企微').split('直播带货')[0])
        CHARTS[key] = (title.replace('书链客', '八腕智能'), fact, kind, controls)
    for slug, _, _, rows in PAGES:
        if slug == 'yunti-ops-payment':
            rows[:] = [[cell('value_wecom_funnel', 12, 54)] if row[0][0] == 'value_wecom_funnel' else row
                       for row in rows if row[0][0] not in ('value_chart_live_rates', 'value_live_detail')]
    title, fact, kind, controls = CHARTS['value_channel_amounts']
    CHARTS['value_channel_amounts'] = ('企微成交金额与返点', fact, kind, {**controls, 'operations_wecom_only': True})
    for key in ('value_products_detail', 'overview_journey_products'):
        controls = CHARTS[key][3]
        controls['metrics'] = [metric for metric in controls['metrics'] if metric != 'live_gmv']

TIME_FILTERS = [
    ('visit_date', LABELS['visit_date']), (OBSERVATION_COLUMN, LABELS[OBSERVATION_COLUMN]),
]
CONTENT_FILTERS = [('grade', '年级'), ('subject', '学科'), ('scene', '场景')]
FINANCE_FILTER_OPTIONS = {
    'grade': FINANCE_RATES, 'sold_category': FINANCE_PRODUCTS,
    'finance_status': FINANCE_STATUSES,
}
COMMON_FILTERS = [*TIME_FILTERS, *CONTENT_FILTERS, ('merchant', '商家'), ('book', '商品')]
OVERVIEW_FILTERS = [
    *TIME_FILTERS, *((field, LABELS[field]) for field in COMMERCE_FIELDS),
    ('lead_product', '引流商品'), ('product', '在售商品'), *CONTENT_FILTERS,
]
STYLE = """
.dashboard-content { background: #f7f7f8; }
.dashboard-component-chart-holder { border: 1px solid #e5e6eb; border-radius: 3px; }
.dashboard-component-chart-holder:has(.big_number_total) { border-top: 2px solid #002fa7; }
.dashboard-component-tabs, .dashboard-markdown { color: #26344a; }
.dashboard-markdown h3 { margin-block: 0; font-size: 17px; }
.big_number_total .header-line {
  font-size: clamp(13px, 2.0vw, 32px) !important;
  line-height: 1.05 !important;
  font-weight: 630;
  font-variant-numeric: tabular-nums;
  letter-spacing: -.025em;
}
.big_number_total .subheader-line { font-size: 10px !important; }
@media (max-width: 700px) {
  .big_number_total .header-line { font-size: clamp(11px, 2.2vw, 17px) !important; }
  .big_number_total .subheader-line { font-size: 9px !important; }
}
"""

KPI_CARD_STYLE = """
.dashboard-component-chart-holder:has(.ops-kpi-header) {
  container-type: inline-size;
  padding: 12px 14px;
  background: linear-gradient(180deg, #fff, #f9fbff);
  border: 1px solid #dce4f0;
  border-radius: 9px;
}
[data-test="slice-header"].ops-kpi-header {
  min-height: 26px;
  align-items: center;
  gap: 4px;
}
[data-test="slice-header"] .header-title:has(.ops-kpi-help) {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.ops-kpi-header .header-title {
  color: #485773;
  font-size: 13px;
  font-weight: 600;
}
.ops-kpi-header .header-title > div:first-child {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ops-kpi-header .header-title .editable-title {
  color: inherit;
  font-size: inherit;
  font-weight: inherit;
}
.ops-kpi-help {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #596b8a;
  font-size: 14px;
  cursor: help;
}
.ops-kpi-help:is(:hover, :focus-visible) {
  background: #eaf0fc;
  color: #002fa7;
}
.ops-kpi-help:focus-visible {
  outline: 2px solid #002fa7;
  outline-offset: 1px;
}
.dashboard-component-chart-holder:has(.ops-kpi-header) .big_number_total .header-line {
  color: #172643 !important;
  font-size: clamp(18px, 12cqi, 32px) !important;
  font-weight: 650;
  line-height: 1.12 !important;
  white-space: nowrap;
}
.ops-kpi-tooltip {
  max-width: min(290px, calc(100vw - 24px));
  white-space: pre-line;
}
@media (max-width: 720px) {
  .grid-row:has(.ops-kpi-header) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .grid-row:has(.ops-kpi-header) > .dragdroppable-column {
    min-width: 0;
    margin: 0 !important;
  }
  .grid-row:has(.ops-kpi-header) .resizable-container {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
  }
}
""".strip()


# Superset mounts each chart options menu in a portal outside the chart.
DOWNLOAD_MENU_STYLE = """
ul[id^="slice_"][id$="-menu"] > li:not(:has(> [data-menu-id$="-menu-download"])) {
  display: none !important;
}
""".strip()


TABLE_PAGINATION_STYLE = """
.dashboard-component-chart-holder .dt-select-page-size {
  display: none;
}
.dashboard-component-chart-holder .dt-controls {
  padding-bottom: 4px;
}
.dashboard-component-chart-holder .dt-controls > .row {
  justify-content: flex-end;
}
.dashboard-component-chart-holder .table.table-condensed :is(th, td) {
  padding-block: 2px;
  line-height: 17px;
}
.dashboard-component-chart-holder .dt-pagination {
  padding: 4px 0 0;
}
.dashboard-component-chart-holder .dt-pagination .pagination {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
}
.dashboard-component-chart-holder .dt-pagination .pagination > li {
  margin: 0;
}
.dashboard-component-chart-holder .dt-pagination .pagination > li > :is(a, span) {
  display: grid;
  place-items: center;
  min-width: 26px;
  min-height: 26px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: #455268;
  font-variant-numeric: tabular-nums;
  text-decoration: none;
}
.dashboard-component-chart-holder .dt-pagination .pagination > li > a:hover {
  background: #f4f6fa;
  color: #002fa7;
}
.dashboard-component-chart-holder .dt-pagination .pagination > li > a:focus-visible {
  outline: 2px solid #002fa7;
  outline-offset: 1px;
}
.dashboard-component-chart-holder .dt-pagination ul.pagination > li.active > a,
.dashboard-component-chart-holder .dt-pagination ul.pagination > li.active > a:is(:hover, :focus) {
  background: #edf2ff;
  border-color: #cbd8ff;
  color: #002fa7;
  font-weight: 600;
}
""".strip()

TABLE_PAGINATION_POSITION = """
.dashboard-component-chart-holder div:has(> .dt-pagination) {
  display: flex;
  flex-direction: column;
}
.dashboard-component-chart-holder .dt-pagination {
  flex-shrink: 0;
  margin-block-start: auto;
}
""".strip()


# Match the automatic filter scope card, separate from the date and value pickers.
FILTER_SCOPE_STYLE = """
.ant-popover:has(.ant-popover-inner-content > div > div:first-child > div > [data-test="filter"]) {
  display: none !important;
}
""".strip()

FILTER_SUMMARY_START = '/* Operations filter summaries */'
FILTER_SUMMARY_END = '/* End operations filter summaries */'
FILTER_SUMMARY_STYLE = """
[data-test="filter-bar__clear-button"] {
  display: none !important;
}
[data-test="dashboard-component-chart-holder"] .filter-counts {
  display: none !important;
}
[data-test^="NATIVE_FILTER-ops-"].ant-select-multiple .ant-select-selection-overflow {
  position: relative;
}
[data-test^="NATIVE_FILTER-ops-"] .ant-select-selection-overflow::before {
  content: var(--ops-all-selected-label, none);
  position: absolute;
  inset-inline-start: 4px;
  align-self: center;
  color: #26344a;
  pointer-events: none;
}
[data-test^="NATIVE_FILTER-ops-"] .ant-select-selection-overflow-item:not(.ant-select-selection-overflow-item-suffix) {
  visibility: var(--ops-selection-tag-visibility, revert);
}
:is([data-test="NATIVE_FILTER-ops-subject"], [data-test="NATIVE_FILTER-ops-merchant"],
    [data-test="NATIVE_FILTER-ops-book"], [data-test="NATIVE_FILTER-ops-lead_product"])[data-ops-all-selected="true"]
.ant-select-selection-overflow:not(:has(input[value]:not([value=""]))) {
  --ops-all-selected-label: "全部";
  --ops-selection-tag-visibility: hidden;
}
""".strip()


def with_css(css, rule):
    existing = (css or '').rstrip()
    if rule in existing:
        return existing
    return (existing + '\n\n' + rule).lstrip()


def full_selection_selector(filter_id, count):
    # Responsive Ant Select renders some tags plus a "+ N ..." remainder.
    # Count both groups without hiding space that the component measures.
    item = '.ant-select-selection-overflow-item'
    tag = f'{item}:not({item}-rest,{item}-suffix)'
    rest = f'{item}-rest'
    variants = []
    for visible in range(count + 1):
        exact_size = f':not(:has(> :nth-child({visible + 1} of {tag})))'
        if visible:
            exact_size += f':has(> :nth-child({visible} of {tag}))'
        remaining = count - visible
        if remaining:
            exact_size += f':has(> {rest} > [title="+ {remaining} ..."])'
        else:
            exact_size += f':not(:has(> {rest}))'
        variants.append(exact_size)
    return (
        f'[data-test={json.dumps(filter_id)}].ant-select-multiple '
        f'.ant-select-selection-overflow:not(:has(input[value]:not([value=""])))'
        f':is({", ".join(variants)})'
    )


def filter_summary_css(css, native_filters):
    before, marker, after = (css or '').partition(FILTER_SUMMARY_START)
    if marker:
        _, _, after = after.partition(FILTER_SUMMARY_END)
    selectors = []
    for item in native_filters:
        value = item.get('defaultDataMask', {}).get('filterState', {}).get('value')
        if (item['filterType'] == 'filter_select' and item['id'] != 'NATIVE_FILTER-ops-subject'
                and isinstance(value, list) and value):
            selectors.append(full_selection_selector(item['id'], len(value)))
    summary = '\n'.join([
        FILTER_SUMMARY_START, FILTER_SUMMARY_STYLE,
        ',\n'.join(selectors) + ' { --ops-all-selected-label: "全部"; --ops-selection-tag-visibility: hidden; }',
        FILTER_SUMMARY_END,
    ])
    return with_css((before + after).strip(), summary)


def database_for(path, name, expose_in_sqllab):
    database = db.session.query(Database).filter_by(database_name=name).one_or_none()
    if not database:
        database = Database(database_name=name, sqlalchemy_uri=f'duckdb:///{path}',
                            extra=json.dumps({'engine_params': {'connect_args': {'read_only': True}}}),
                            expose_in_sqllab=expose_in_sqllab)
        db.session.add(database)
        db.session.flush()
    return database


def write_library_datasets(admin, public, manager):
    """Install the groupings published as read-only demo files."""
    from daily_events import METRICS as DAILY_METRICS, sample as daily_events_sample
    from operations.scoped_metrics import MERCHANTS, query_metrics

    groupings = {'overview': 'scene', 'channels': 'scene', 'payment': 'book', 'settlement': 'scene'}
    samples = {section: query_metrics(list(MERCHANTS), section, group, None, None)
               for section, group in groupings.items()}
    database = database_for(DATABASE, '云梯经营场景（模拟数据）', expose_in_sqllab=True)
    with duckdb.connect(str(DATABASE)) as source:
        samples['daily'] = daily_events_sample(source)
        daily_types = {key: kind for key, _, kind in DAILY_METRICS}
        for section, sample in samples.items():
            table = 'library_demo_' + section
            columns = [('label', 'VARCHAR', sample['group']), *[
                (metric['id'], daily_types.get(metric['id'], 'DOUBLE') if section == 'daily' else 'DOUBLE', metric['label'])
                for metric in sample['metrics']]]
            definitions = ', '.join(f'"{name}" {kind}' for name, kind, _ in columns)
            source.execute(f'CREATE OR REPLACE TABLE {table} ({definitions})')
            placeholders = ', '.join('?' for _ in columns)
            source.executemany(f'INSERT INTO {table} VALUES ({placeholders})',
                               [[row[name] for name, _, _ in columns] for row in sample['rows']])
            dataset = db.session.query(SqlaTable).filter_by(database_id=database.id, table_name=table).one_or_none()
            if dataset is None:
                dataset = SqlaTable(table_name=table, database=database, owners=[admin],
                                    description='内部模拟 · ' + sample['source'] + '（数据文件的分组汇总）')
                db.session.add(dataset)
                db.session.flush()
            existing_columns = {column.column_name for column in dataset.columns}
            dataset.columns.extend(TableColumn(column_name=name, type=kind, verbose_name=label,
                                               filterable=True, groupby=True, is_active=True)
                                   for name, kind, label in columns if name not in existing_columns)
            permission = manager.find_permission_view_menu('datasource_access', dataset.get_perm())
            if not permission:
                permission = manager.add_permission_view_menu('datasource_access', dataset.get_perm())
            if permission not in public.permissions:
                public.permissions.append(permission)
    db.session.commit()


def write_datasets(admin, public, manager, fact_names=None):
    if fact_names is None:
        fact_names = [fact for fact in FACTS if fact not in BOOKLN_FACTS or BOOKLN_DATABASE.exists()]
    datasets = {}
    with ExitStack() as stack:
        connections = {}
        for fact in fact_names:
            description = FACTS[fact]
            actual = fact in BOOKLN_FACTS
            if actual not in connections:
                path, name = ((BOOKLN_DATABASE, CHANNEL_NAME) if actual
                              else (DATABASE, DATABASE_NAME))
                connections[actual] = (
                    database_for(path, name, expose_in_sqllab=not actual),
                    stack.enter_context(duckdb.connect(str(path), read_only=True)),
                )
            database, source = connections[actual]
            options_table = fact in FILTER_OPTION_DATASETS
            # Superset requires globally unique dataset names, including across databases.
            table_name = 'bawan_' + fact if BAWAN else fact
            sql = VIRTUAL_DATASET_SQL.get(fact)
            if BAWAN and not sql:
                sql = f'SELECT * FROM {fact}'
            observed = fact in OBSERVED_DATASETS
            dataset = db.session.query(SqlaTable).filter_by(database_id=database.id, table_name=table_name).one_or_none()
            if not dataset:
                dataset = SqlaTable(table_name=table_name, database=database, owners=[admin],
                                    main_dttm_col=None if options_table else 'visit_date',
                                    description=description if options_table or actual else '模拟数据。' + description)
                db.session.add(dataset)
                db.session.flush()
            if sql:
                dataset.sql = sql
            if observed or fact in {FINANCE_LEDGER, FINANCE_PROFIT, VALUE_ACTIVITY, VALUE_LIFECYCLE,
                                    VALUE_VISUALS, VALUE_WECOM_FUNNEL, VALUE_LIVE_FUNNEL, VALUE_PURCHASE_DELAYS}:
                physical_sql = describe_observed(sql)
                fields = source.execute(f'DESCRIBE ({physical_sql})').fetchall()
            elif not dataset.columns or fact in {OVERVIEW_COMMERCE, FINANCE_LEDGER, FINANCE_PROFIT, FINANCE_RATES}:
                relation = f'({sql})' if sql else fact
                fields = source.execute(f'DESCRIBE {relation}').fetchall()
            else:
                fields = []
            if fact == RECEPTION_COHORT:
                dataset.description = '模拟数据。' + description
            elif fact == FAN_VALUE:
                dataset.metrics[:] = [metric for metric in dataset.metrics if metric.metric_name != 'net_per_fan']
                dataset.description = '模拟数据。' + description
            elif fact == FINANCE_LEDGER:
                obsolete_metrics = {'sales_exchange', 'platform_retained', 'partner_pending', 'partner_unbilled',
                                    'source_rate', 'unpriced_leads'}
                dataset.metrics[:] = [metric for metric in dataset.metrics if metric.metric_name not in obsolete_metrics]
                columns = {column for column, *_ in fields}
                dataset.columns[:] = [column for column in dataset.columns
                                      if column.column_name in columns
                                      or (column.expression and column.column_name != 'revenue_step')]
                for column in dataset.columns:
                    if column.column_name == 'finance_paid_day':
                        column.expression = None
                dataset.description = '模拟数据。' + description
            elif fact == FINANCE_PROFIT:
                dataset.metrics[:] = [metric for metric in dataset.metrics
                                      if metric.metric_name not in {'period_order', 'covered_days'}]
                dataset.columns[:] = [column for column in dataset.columns
                                      if column.column_name not in {'finance_month', 'finance_quarter', 'finance_year'}]
            elif dataset.description and '好友' in dataset.description:
                dataset.description = dataset.description.replace('好友', '用户')
            value_labels = {'lead_product': '引流商品', 'product': '在售商品'} if fact in VALUE_DATASETS else {}
            for table_column in dataset.columns:
                if table_column.column_name in value_labels:
                    table_column.verbose_name = value_labels[table_column.column_name]
                elif table_column.column_name in ('book', 'visit_date', 'added_date', 'fan_ref',
                                                'ltv_age', 'cumulative_platform_share', 'lead_product'):
                    table_column.verbose_name = LABELS[table_column.column_name]
            existing_columns = {column.column_name for column in dataset.columns}
            for column, dtype, *_ in fields:
                if column not in existing_columns:
                    dataset.columns.append(TableColumn(
                        column_name=column, type=dtype,
                        verbose_name=('渠道' if column == 'application' and fact == CHANNEL_DAILY
                                      else value_labels[column] if column in value_labels
                                      else '商品' if column == 'product' and fact == OVERVIEW_SALES
                                      else LABELS.get(column)),
                        is_dttm=column in TIME_FIELDS, groupby=True, filterable=True, is_active=True,
                    ))
            for name, expression in DISPLAY_COLUMNS.get(fact, {}).items():
                if name not in existing_columns:
                    dataset.columns.append(TableColumn(
                        column_name=name, type='VARCHAR', verbose_name=LABELS[name],
                        expression=expression, is_dttm=False, groupby=True, filterable=True, is_active=True
                    ))
            existing_metrics = {metric.metric_name: metric for metric in dataset.metrics}
            for name, (label, expression, fmt) in METRICS[fact].items():
                if BAWAN:
                    expression = expression.replace('书链客', '八腕智能')
                metric = existing_metrics.get(name)
                if metric is None:
                    dataset.metrics.append(SqlMetric(metric_name=name, verbose_name=label, expression=expression,
                                                     d3format=fmt))
                else:
                    metric.verbose_name, metric.expression, metric.d3format = label, expression, fmt
            perm = manager.find_permission_view_menu('datasource_access', dataset.get_perm())
            if not perm:
                perm = manager.add_permission_view_menu('datasource_access', dataset.get_perm())
            if perm not in public.permissions:
                public.permissions.append(perm)
            datasets[fact] = dataset
    return datasets


def chart_component(component_id, row_id, chart_slice, width, height):
    return {
        'id': component_id, 'type': 'CHART', 'children': [],
        'parents': ['ROOT_ID', 'GRID_ID', row_id],
        'meta': {'width': width, 'height': height, 'chartId': chart_slice.id,
                 'sliceName': chart_slice.slice_name, 'uuid': str(chart_slice.uuid)},
    }


def layout(dashboard, rows, slices):
    result = {
        'DASHBOARD_VERSION_KEY': 'v2',
        'ROOT_ID': {'id': 'ROOT_ID', 'type': 'ROOT', 'children': ['GRID_ID']},
        'GRID_ID': {'id': 'GRID_ID', 'type': 'GRID', 'parents': ['ROOT_ID'], 'children': []},
        'HEADER_ID': {'id': 'HEADER_ID', 'type': 'HEADER', 'meta': {'text': dashboard.dashboard_title}},
    }
    def add_markdown(row_no, code, height=7):
        heading_row = f'ROW-ops-heading-{row_no}'
        heading = f'MARKDOWN-ops-heading-{row_no}'
        result['GRID_ID']['children'].append(heading_row)
        result[heading_row] = {'type': 'ROW', 'id': heading_row, 'parents': ['ROOT_ID', 'GRID_ID'],
                               'children': [heading], 'meta': {'background': 'BACKGROUND_TRANSPARENT'}}
        result[heading] = {'type': 'MARKDOWN', 'id': heading, 'parents': ['ROOT_ID', 'GRID_ID', heading_row],
                           'children': [], 'meta': {'width': 12, 'height': height, 'code': code}}

    for row_no, cells in enumerate(rows):
        label = {
            'profile_region_map': '企微用户画像（示例）',
            'bookln_ad_daily': '广告位跳转',
            'finance_net': '商品销售收入',
            'finance_partner_due': '事业部导粉结算',
            'value_wecom_funnel': '企微转化' if BAWAN else '企微与直播转化',
            'value_product_sales_chart': '商品表现',
            'value_retention_curve': '用户生命周期',
            ('value_products_detail' if BAWAN else 'value_live_detail'): '数据明细',
        }.get(cells[0][0])
        if label:
            add_markdown(row_no, f'### {label}')
        first_chart = cells[0][0]
        if first_chart == 'channel_comparison':
            heading = 'AI 经营项目导粉与用户画像' + (' · 预览' if PROJECT_PREVIEW else '')
            if PROJECT_RANGE:
                start, end = PROJECT_RANGE
                add_markdown(row_no, f'### {heading}\n\n导粉数据覆盖 {start} 至 {end}。', 10)
            else:
                add_markdown(row_no, f'### {heading}\n\n'
                             '渠道导粉人数与年级、地域、学科画像待接入。', 10)
        row_id = f'ROW-ops-{row_no}'
        result['GRID_ID']['children'].append(row_id)
        result[row_id] = {'id': row_id, 'type': 'ROW', 'parents': ['ROOT_ID','GRID_ID'], 'children': [],
                          'meta': {'background': 'BACKGROUND_TRANSPARENT'}}
        for col_no, (key, width, height) in enumerate(cells):
            cid = f'CHART-ops-{row_no}-{col_no}'
            result[row_id]['children'].append(cid)
            result[cid] = chart_component(cid, row_id, slices[key], width, height)
    return result


def filter_config(column, name, dataset_id, default):
    is_date = column == 'visit_date'
    is_observation = column == OBSERVATION_COLUMN
    option_order = {'sortMetric': f'{column}_order', 'sortAscending': True} if column in ('grade', 'subject') else {}
    if column == 'subject':
        option_order['gradeSubjects'] = CURRICULUM
    if is_observation:
        extra_form_data = {}
        filter_state = {'value': OBSERVATION_DEFAULT}
    elif is_date:
        extra_form_data = {'time_range': default}
        filter_state = {'label': default, 'value': default}
    else:
        extra_form_data = {'filters': [{'col': column, 'op': 'IN', 'val': default}]}
        filter_state = {'label': ', '.join(default), 'value': default}
    return {
        'id': f'NATIVE_FILTER-ops-{column}', 'type': 'NATIVE_FILTER', 'name': name,
        'filterType': 'filter_time' if is_date or is_observation else 'filter_select',
        'targets': [{}] if is_date or is_observation else [{'datasetId': dataset_id, 'column': {'name': column}}],
        'defaultDataMask': {'extraFormData': extra_form_data, 'filterState': filter_state, 'ownState': {}},
        'controlValues': {} if is_date or is_observation else {'multiSelect': True, 'searchAllOptions': False, 'creatable': False,
                                           'enableEmptyFilter': False, 'inverseSelection': False, **option_order},
        'cascadeParentIds': ['NATIVE_FILTER-ops-grade'] if column == 'subject' else [],
        'scope': {'rootPath': ['ROOT_ID'], 'excluded': []},
    }


def build_native_filters(fact, datasets, filters, *, overview=False):
    with duckdb.connect(str(DATABASE), read_only=True) as source:
        finance = fact == FINANCE_LEDGER
        relation = f'({FINANCE_LEDGER_SQL})' if finance else fact
        date_relation = relation if finance else VISIT
        start, end = source.execute(f'SELECT MIN(visit_date)::DATE, MAX(visit_date)::DATE FROM {date_relation}').fetchone()
        if overview:
            start = min(start, source.execute('SELECT MIN(added_on) FROM value_fans').fetchone()[0])
        date_range = f'{start} : {end + timedelta(days=1)}'
        commerce_options = {field: defaultdict(list) for field in COMMERCE_FIELDS[1:]}
        lead_products = defaultdict(list)
        if overview:
            for unit, merchant in source.execute(f"{VIRTUAL_DATASET_SQL[OVERVIEW_COMMERCE]} ORDER BY 1, 2").fetchall():
                commerce_options['merchant'][unit].append(merchant)
            catalog_sql = VIRTUAL_DATASET_SQL[OVERVIEW_FILTER_OPTIONS['lead_product']]
            for merchant, title in source.execute(f'SELECT merchant, lead_product FROM ({catalog_sql}) ORDER BY 1, 2').fetchall():
                lead_products[merchant].append(title)
        elif finance:
            for unit, merchant in source.execute(f'{FINANCE_COMMERCE_SQL} ORDER BY 1, 2').fetchall():
                commerce_options['merchant'][unit].append(merchant)
        result = []
        for column, label in filters:
            target = {'grade': GRADE_OPTIONS, 'subject': SUBJECT_OPTIONS}.get(column, fact)
            known_options = FINANCE_FILTER_OPTIONS.get(column) if finance else None
            if overview:
                known_options = VALUE_PRODUCTS if column == 'product' else OVERVIEW_FILTER_OPTIONS.get(column)
            commerce = overview and column in COMMERCE_FIELDS or finance and column in ('business_unit', 'merchant')
            if column == 'visit_date':
                default = date_range
            elif column == OBSERVATION_COLUMN:
                default = OBSERVATION_DEFAULT
            elif column == 'grade':
                grades = f"({FINANCE_RATES_SQL})" if finance else GRADE_OPTIONS
                default = [row[0] for row in source.execute(f'SELECT grade FROM {grades} ORDER BY grade_rank').fetchall()]
            elif column == 'subject':
                default = ALL_SUBJECTS
            elif commerce and column == 'business_unit':
                default = ['全部']
            elif commerce:
                default = sorted({value for values in commerce_options[column].values() for value in values})
            else:
                # The field and table identifiers come from the dashboard definitions.
                options_relation = f"({VIRTUAL_DATASET_SQL[known_options]})" if known_options else relation
                default = [row[0] for row in source.execute(
                    f'SELECT DISTINCT {column} FROM {options_relation} WHERE {column} IS NOT NULL ORDER BY {column}'
                ).fetchall()]
            if commerce:
                unit_options, merchant_options = ((FINANCE_UNITS, FINANCE_COMMERCE) if finance
                                                  else (OVERVIEW_BUSINESS_UNITS, OVERVIEW_COMMERCE))
                known_options = unit_options if column == 'business_unit' else merchant_options
            if known_options:
                target = known_options
                default = [value for value in default if value != UNLABELLED]
            item = filter_config(column, label, datasets[target].id, default)
            if known_options:
                item['defaultDataMask']['extraFormData'] = {}
                item['controlValues']['operationsFullSelectionUnrestricted'] = True
            if commerce:
                if column == 'business_unit':
                    item['controlValues']['multiSelect'] = False
                    if finance:
                        item['controlValues'].update(sortMetric='business_unit_order', sortAscending=True)
                else:
                    item['cascadeParentIds'] = ['NATIVE_FILTER-ops-business_unit']
                    item['controlValues']['businessUnitOptions'] = commerce_options[column]
            if column == 'lead_product':
                item['cascadeParentIds'] = ['NATIVE_FILTER-ops-business_unit', 'NATIVE_FILTER-ops-merchant']
                item['controlValues'].update(
                    merchantLeadProducts=lead_products, businessUnitOptions=commerce_options['merchant'],
                )
            if overview and column == 'subject':
                item['controlValues']['gradeSubjects'] = {
                    grade: subjects for grade, subjects in CURRICULUM.items() if grade != UNLABELLED
                }
            result.append(item)
    return result


def build_bookln_filters(slug, datasets, slices):
    result = []
    with duckdb.connect(str(BOOKLN_DATABASE), read_only=True) as source:
        for column, label, target in BOOKLN_FILTERS[slug]:
            if column == 'visit_date':
                start, end = source.execute(f'SELECT MIN(visit_date), MAX(visit_date) FROM {target}').fetchone()
                if target == BOOKLN_MONTHLY:
                    end = end.replace(day=monthrange(end.year, end.month)[1])
                default = f'{start} : {end + timedelta(days=1)}'
                applicable = {BOOKLN_MONTHLY, BOOKLN_PLACEMENT} if target == BOOKLN_MONTHLY else {
                    BOOKLN_PLATFORM, CHANNEL_DAILY, PROJECT_PROFILE,
                }
            else:
                default = [row[0] for row in source.execute(
                    f'SELECT DISTINCT {column} FROM {target} ORDER BY {column}'
                ).fetchall()]
                applicable = {target, PROJECT_PROFILE} if target == CHANNEL_DAILY else {target}
            item = filter_config(column, label, datasets[target].id, default)
            item['scope']['excluded'] = [chart_slice.id for key, chart_slice in slices.items()
                                         if CHARTS[key][1] not in applicable]
            if column == 'visit_date' and target == BOOKLN_MONTHLY:
                item['controlValues']['operationsPeriod'] = 'month'
            result.append(item)
    return result


def build_value_filters(datasets):
    sources = defaultdict(list)
    with duckdb.connect(str(DATABASE), read_only=True) as source:
        for merchant, title in source.execute(VALUE_DATASETS[VALUE_SOURCES] + ' ORDER BY 1, 2').fetchall():
            sources[merchant].append(title)
        start, end = source.execute('SELECT MIN(added_on), cutoff() FROM value_fans').fetchone()
        products = [row[0] for row in source.execute(VALUE_DATASETS[VALUE_PRODUCTS] + ' ORDER BY product').fetchall()]
        grades = [row[0] for row in source.execute(
            f"SELECT grade FROM ({VALUE_DATASETS[VALUE_GRADES]}) ORDER BY grade_rank"
        ).fetchall()]
    date_range = f'{start} : {end + timedelta(days=1)}'
    period = filter_config('visit_date', '日期口径', None, date_range)
    period.update(id=VALUE_DATE)
    period['defaultDataMask']['filterState'].update(
        value=json.dumps({'mode': 'calendar', 'range': date_range, 'days': 0}), label='全部时间'
    )
    period['defaultDataMask']['extraFormData']['filters'] = [
        {'col': DATE_MODE_COLUMN, 'op': 'IN', 'val': ['calendar']},
    ]
    grade = filter_config('grade', '年级', datasets[VALUE_GRADES].id, grades)
    merchant = filter_config('merchant', '商家', datasets[VALUE_SOURCES].id, list(sources))
    lead = filter_config('lead_product', '引流商品', datasets[VALUE_SOURCES].id,
                         sorted({title for titles in sources.values() for title in titles}))
    lead['cascadeParentIds'] = [merchant['id']]
    lead['controlValues']['merchantLeadProducts'] = sources
    product = filter_config('product', '在售商品', datasets[VALUE_PRODUCTS].id, products)
    for item in (grade, merchant, lead, product):
        item['defaultDataMask']['extraFormData'] = {}
        item['controlValues']['operationsFullSelectionUnrestricted'] = True
    return [period, grade, merchant, lead, product]


OPERATIONS_COLOR_SCHEME = 'operationsCool'


def write_chart(key, dashboard, dataset, admin, chart_slice=None):
    chart_title, table_name, kind, controls = CHARTS[key]
    if not chart_slice:
        chart_slice = Slice(slice_name=chart_title, owners=[admin], datasource_type='table',
                            datasource_id=dataset.id, viz_type=kind)
        db.session.add(chart_slice)
        db.session.flush()
    chart_slice.slice_name = chart_title
    chart_slice.viz_type = kind
    chart_slice.datasource_id = dataset.id
    chart_slice.description = f'{FACTS[table_name]}\nyunti-ops:{key}'
    params = {
        'datasource': f'{dataset.id}__table', 'slice_id': chart_slice.id, 'viz_type': kind,
        'color_scheme': OPERATIONS_COLOR_SCHEME,
        'time_range': 'No filter',
        'granularity_sqla': 'visit_date', 'adhoc_filters': [], 'dashboards': [dashboard.id],
        **controls
    }
    if dashboard.slug == dashboard_slug('yunti-ops-overview') and set(params.get('groupby', ())) & {'grade', 'subject'}:
        params['adhoc_filters'] = [*params['adhoc_filters'], *[
            where(column, [UNLABELLED], operator='NOT IN') for column in ('grade', 'subject')
        ]]
    chart_slice.params = json.dumps(params, ensure_ascii=False)
    chart_slice.query_context = None
    return chart_slice


def write_dashboards(admin, datasets, pages=PAGES):
    for slug, title, fact, rows in pages:
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one_or_none()
        if not dashboard:
            dashboard = Dashboard(slug=dashboard_slug(slug), dashboard_title=title, owners=[admin], published=True)
            db.session.add(dashboard)
            db.session.flush()
        dashboard.dashboard_title = title
        previous = {line: item for item in dashboard.slices
                    for line in (item.description or '').splitlines() if line.startswith('yunti-ops:')}
        slices = {}
        for key, _, _ in (component for row in rows for component in row):
            dataset = datasets[CHARTS[key][1]]
            chart_slice = previous.get(f'yunti-ops:{key}')
            if chart_slice is None and key == 'overview_reception_cohort':
                chart_slice = db.session.query(Slice).filter(
                    Slice.datasource_id == dataset.id,
                    Slice.description.endswith('\nyunti-ops:overview_reception_cohort'),
                ).one_or_none()
            slices[key] = write_chart(key, dashboard, dataset, admin, chart_slice)
        dashboard.slices = list(slices.values())
        dashboard.position_json = json.dumps(layout(dashboard, rows, slices), ensure_ascii=False)
        filters = OVERVIEW_FILTERS if slug == 'yunti-ops-overview' else list(COMMON_FILTERS)
        if fact == FINANCE_LEDGER:
            filters = [
                ('visit_date', '自然日'), ('business_unit', '事业部'), ('merchant', '商家'),
                ('sold_category', '商品类型'), ('grade', '年级'),
                ('finance_status', '结算状态'),
            ]
        if slug == 'yunti-ops-funnel':
            filters.append(('eligibility', '可导粉资格'))
        actual = fact in BOOKLN_FACTS
        if actual:
            native_filters = build_bookln_filters(slug, datasets, slices)
        elif fact == VALUE_ACTIVITY:
            native_filters = build_value_filters(datasets)
        else:
            native_filters = build_native_filters(fact, datasets, filters, overview=slug == 'yunti-ops-overview')
        if slug == 'yunti-ops-overview':
            date, _, *dimensions = native_filters
            date_range = date['defaultDataMask']['filterState']['value']
            date.update(id=OVERVIEW_DATE_FILTER_ID, name='日期口径')
            date['defaultDataMask']['filterState'].update(
                value=json.dumps({'mode': 'calendar', 'range': date_range, 'days': 0}), label='全部时间')
            date['defaultDataMask']['extraFormData']['filters'] = [
                {'col': DATE_MODE_COLUMN, 'op': 'IN', 'val': ['calendar']}
            ]
            native_filters = [date, *dimensions]
            product = next(item for item in dimensions if item['id'] == 'NATIVE_FILTER-ops-product')
            product['description'] = '筛选在售商品成交明细，商品目录与产值明细一致。'
            product['scope']['excluded'] = [
                item.id for key, item in slices.items() if CHARTS[key][1] != OVERVIEW_SALES
            ]
        css = with_css(with_css(with_css(STYLE, KPI_CARD_STYLE), DOWNLOAD_MENU_STYLE), FILTER_SCOPE_STYLE)
        css = with_css(with_css(css, TABLE_PAGINATION_STYLE), TABLE_PAGINATION_POSITION)
        dashboard.css = filter_summary_css(css, native_filters)
        if slug == 'yunti-ops-funnel' and not actual:
            native_filters[-1]['scope']['excluded'] = [slices['funnel_steps'].id]
        if fact == FINANCE_LEDGER:
            date = native_filters[0]
            date_range = date['defaultDataMask']['extraFormData']['time_range']
            date['defaultDataMask']['filterState'].update(
                value=json.dumps({'range': date_range, 'grain': 'month'}), label='全部时间')
            for item in native_filters[1:]:
                column = item['targets'][0]['column']['name']
                applicable = (
                    FINANCE_SETTLEMENT_CHARTS if column == 'finance_status' else
                    FINANCE_SALES_CHARTS | {'finance_profit_month'} if column == 'sold_category' else
                    {key for key in slices if CHARTS[key][1] == FINANCE_LEDGER
                     or CHARTS[key][1] == FINANCE_PROFIT}
                )
                item['scope']['excluded'] = [chart.id for key, chart in slices.items() if key not in applicable]
        if slug == 'yunti-ops-payment':
            team = filter_config('visit_date', '团队', None, 'No filter')
            team['id'] = 'NATIVE_FILTER-ops-team'
            team['defaultDataMask']['extraFormData'] = {}
            team['scope']['excluded'] = [chart.id for chart in slices.values()]
            native_filters.insert(0, team)
        all_ids = [item.id for item in slices.values()]
        cross = {}
        for key, source in slices.items():
            if CHARTS[key][3].get('emit_filter'):
                source_fact = CHARTS[key][1]
                scoped = actual or source_fact == FAN_PROFILE
                compatible_facts = {source_fact}
                if key == 'channel_comparison':
                    compatible_facts.add(PROJECT_PROFILE)
                ids = [target.id for target_key, target in slices.items() if target_key != key
                       and (key != 'channel_comparison' or target_key != 'channel_daily_rank')
                       and (not scoped or CHARTS[target_key][1] in compatible_facts)]
                scope = 'global'
                if scoped:
                    scope = {'rootPath': ['ROOT_ID'], 'excluded': [i for i in all_ids if i not in ids]}
                cross[str(source.id)] = {'id': source.id, 'crossFilters': {'scope': scope, 'chartsInScope': ids}}
        dashboard.json_metadata = json.dumps({
            'native_filter_configuration': native_filters, 'filter_bar_orientation': 'HORIZONTAL',
            'cross_filters_enabled': True,
            'chart_configuration': cross,
            'color_scheme': '' if slug == 'yunti-ops-funnel' else OPERATIONS_COLOR_SCHEME,
            'global_chart_configuration': {'scope': {'rootPath': ['ROOT_ID'], 'excluded': []},
                                           'chartsInScope': all_ids}
        }, ensure_ascii=False)
        print(f'{dashboard.id:>3} {slug} {len(slices)} charts')
    db.session.commit()


def sync_dashboard_access(manager, public):
    editor = manager.find_role('Yunti Local Chart Editor')
    if not editor:
        raise RuntimeError('本地图表编辑角色尚未配置')
    permission = manager.find_permission_view_menu('can_dashboard', 'Superset')
    if not permission:
        raise RuntimeError('找不到 Superset 看板访问权限')
    if permission not in editor.permissions:
        editor.permissions.append(permission)
    for slug, _, _, _ in PAGES:
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one()
        for role in (public, editor):
            if role not in dashboard.roles:
                dashboard.roles.append(role)
    db.session.commit()


def sync_download_menu():
    for slug, _, _, _ in PAGES:
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one()
        dashboard.css = with_css(dashboard.css, DOWNLOAD_MENU_STYLE)
    db.session.commit()


def sync_filter_display():
    for slug, _, _, _ in PAGES:
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one()
        metadata = json.loads(dashboard.json_metadata)
        native_filters = metadata['native_filter_configuration']
        for filter_item in native_filters:
            filter_item.pop('description', None)
            if filter_item['filterType'] == 'filter_select':
                filter_item['controlValues']['creatable'] = False
        dashboard.json_metadata = json.dumps(metadata, ensure_ascii=False)
        dashboard.css = filter_summary_css(with_css(dashboard.css, FILTER_SCOPE_STYLE), native_filters)
    db.session.commit()


def sync_table_pagination():
    for slug, _, _, _ in PAGES:
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one()
        dashboard.css = with_css(with_css(dashboard.css, TABLE_PAGINATION_STYLE), TABLE_PAGINATION_POSITION)
        for chart_slice in dashboard.slices:
            if chart_slice.viz_type != 'table':
                continue
            params = json.loads(chart_slice.params)
            page_length = COHORT_PAGE_LENGTH if params.get('operations_cohort_matrix') else TABLE_PAGE_LENGTH
            if params.get('page_length') != page_length or params.get('include_search') is not False:
                params.update(page_length=page_length, include_search=False)
                chart_slice.params = json.dumps(params, ensure_ascii=False)
    db.session.commit()


def sync_operations_dimensions(admin, public, manager):
    subject_options = write_datasets(admin, public, manager, (SUBJECT_OPTIONS,))[SUBJECT_OPTIONS]
    book_id = 'NATIVE_FILTER-ops-book'
    subject_id = 'NATIVE_FILTER-ops-subject'
    filter_order = {f'NATIVE_FILTER-ops-{column}': order for order, (column, _) in enumerate(COMMON_FILTERS)}
    overview_order = {f'NATIVE_FILTER-ops-{column}': order for order, (column, _) in enumerate(OVERVIEW_FILTERS)}
    overview_order[OVERVIEW_DATE_FILTER_ID] = 0
    renamed_charts = {f'yunti-ops:{key}': CHARTS[key][0] for key in ('traffic_content', 'funnel_drill')}
    datasource_ids = set()
    for slug, _, _, _ in PAGES:
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one()
        metadata = json.loads(dashboard.json_metadata)
        filters = metadata['native_filter_configuration']
        for item in filters:
            if item['id'] == book_id:
                item['name'] = LABELS['book']
            elif item['id'] == subject_id and slug != 'yunti-ops-overview':
                subject_filter = filter_config('subject', LABELS['subject'], subject_options.id, ALL_SUBJECTS)
                subject_filter['scope'] = item['scope']
                item.update(subject_filter)
        order = overview_order if slug == 'yunti-ops-overview' else filter_order
        filters.sort(key=lambda item: order.get(item['id'], len(order)))
        dashboard.json_metadata = json.dumps(metadata, ensure_ascii=False)
        dashboard.css = filter_summary_css(dashboard.css, filters)
        titles = {}
        for chart_slice in dashboard.slices:
            datasource_ids.add(chart_slice.datasource_id)
            for line in (chart_slice.description or '').splitlines():
                if line in renamed_charts:
                    chart_slice.slice_name = titles[chart_slice.id] = renamed_charts[line]
        if titles:
            position = json.loads(dashboard.position_json)
            for item in position.values():
                if isinstance(item, dict) and item.get('type') == 'CHART':
                    meta = item['meta']
                    if meta['chartId'] in titles:
                        meta['sliceName'] = titles[meta['chartId']]
            dashboard.position_json = json.dumps(position, ensure_ascii=False)
    for dataset in db.session.query(SqlaTable).filter(SqlaTable.id.in_(datasource_ids)):
        for column in dataset.columns:
            if column.column_name == 'book':
                column.verbose_name = LABELS['book']
    db.session.commit()


def sync_kpi_cards():
    for slug, _, _, rows in PAGES:
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one()
        position = json.loads(dashboard.position_json)
        kpis = {
            f'yunti-ops:{key}': (width, height, CHARTS[key][3]['operations_metric_note'])
            for row in rows for key, width, height in row if CHARTS[key][2] == 'big_number_total'
        }
        sizing = {}
        for chart_slice in dashboard.slices:
            for marker in (chart_slice.description or '').splitlines():
                if marker not in kpis:
                    continue
                width, height, note = kpis[marker]
                params = json.loads(chart_slice.params)
                params['operations_metric_note'] = note
                params.pop('subheader', None)
                params.pop('subheader_font_size', None)
                chart_slice.params = json.dumps(params, ensure_ascii=False)
                sizing[chart_slice.id] = (width, height)
        assert len(sizing) == len(kpis), slug
        for component in position.values():
            if isinstance(component, dict) and component.get('type') == 'CHART':
                meta = component['meta']
                if meta['chartId'] in sizing:
                    meta['width'], meta['height'] = sizing[meta['chartId']]
        dashboard.position_json = json.dumps(position, ensure_ascii=False)
        dashboard.css = with_css(dashboard.css, KPI_CARD_STYLE)


def sync_observation(admin, public, manager):
    write_datasets(admin, public, manager, OBSERVED_DATASETS)
    sync_kpi_cards()
    filter_id = f'NATIVE_FILTER-ops-{OBSERVATION_COLUMN}'
    for slug, _, fact, _ in PAGES:
        if fact not in OBSERVED_DATASETS or slug == 'yunti-ops-overview':
            continue
        dashboard = db.session.query(Dashboard).filter_by(slug=dashboard_slug(slug)).one()
        metadata = json.loads(dashboard.json_metadata)
        filters = metadata['native_filter_configuration']
        date_filter = next(item for item in filters if item['id'] == 'NATIVE_FILTER-ops-visit_date')
        date_filter['name'] = LABELS['visit_date']
        if not any(item['id'] == filter_id for item in filters):
            filters.insert(filters.index(date_filter) + 1, filter_config(
                OBSERVATION_COLUMN, LABELS[OBSERVATION_COLUMN], None, OBSERVATION_DEFAULT,
            ))
        dashboard.json_metadata = json.dumps(metadata, ensure_ascii=False)
    db.session.commit()


parser = argparse.ArgumentParser(description=__doc__)
sync_options = parser.add_mutually_exclusive_group()
sync_options.add_argument('--sync-access', action='store_true', help='仅同步演示看板的访问权限')
sync_options.add_argument('--sync-download-menu', action='store_true', help='仅更新演示看板的图表菜单')
sync_options.add_argument('--sync-filter-display', action='store_true', help='仅同步筛选说明的显示')
sync_options.add_argument('--sync-table-pagination', action='store_true', help='仅同步表格分页和搜索显示')
sync_options.add_argument('--sync-dimensions', action='store_true', help='仅同步商品名称及年级、学科联动')
sync_options.add_argument('--sync-kpi-cards', action='store_true', help='仅同步数字指标卡的口径与布局')
sync_options.add_argument('--sync-observation', action='store_true', help='同步观察周期')
sync_options.add_argument('--sync-business-views', action='store_true', help='同步经营总览和导粉诊断')
sync_options.add_argument('--sync-overview', action='store_true', help='仅同步经营总览')
sync_options.add_argument('--sync-payment', action='store_true', help='仅同步产值明细')
sync_options.add_argument('--sync-settlement', action='store_true', help='仅同步分成结算')
sync_options.add_argument('--sync-bookln', action='store_true', help='同步流量分析和导粉诊断')
options = parser.parse_args()

app = create_app()
with app.app_context():
    from superset.connectors.sqla.models import SqlaTable, SqlMetric, TableColumn
    from superset.models.core import Database
    from superset.models.dashboard import Dashboard
    from superset.models.slice import Slice

    manager = app.appbuilder.sm
    admin = manager.find_user(username='codex_superset')
    public = manager.find_role('Public')
    assert admin and public
    if options.sync_filter_display:
        sync_filter_display()
    elif options.sync_download_menu:
        sync_download_menu()
    elif options.sync_table_pagination:
        sync_table_pagination()
    elif options.sync_dimensions:
        sync_operations_dimensions(admin, public, manager)
    elif options.sync_kpi_cards:
        sync_kpi_cards()
        db.session.commit()
    elif options.sync_observation:
        sync_observation(admin, public, manager)
    elif options.sync_bookln:
        write_dashboards(admin, write_datasets(admin, public, manager, (*BOOKLN_FACTS, FAN_PROFILE)), BOOKLN_PAGES)
    elif options.sync_business_views or options.sync_overview or options.sync_payment or options.sync_settlement:
        if options.sync_payment or options.sync_settlement:
            slugs = ('yunti-ops-payment' if options.sync_payment else 'yunti-ops-settlement',)
        else:
            slugs = ('yunti-ops-overview', 'yunti-ops-funnel') if options.sync_business_views else ('yunti-ops-overview',)
        pages = [page for page in PAGES if page[0] in slugs]
        facts = {GRADE_OPTIONS, SUBJECT_OPTIONS}
        for slug, _, fact, rows in pages:
            facts.add(fact)
            if slug == 'yunti-ops-overview':
                facts.update((*OVERVIEW_FILTER_OPTIONS.values(), OVERVIEW_COMMERCE, OVERVIEW_BUSINESS_UNITS, VALUE_PRODUCTS))
            elif fact == FINANCE_LEDGER:
                facts.update((FINANCE_UNITS, FINANCE_COMMERCE, FINANCE_PRODUCTS, FINANCE_STATUSES, FINANCE_RATES))
            elif fact == VALUE_ACTIVITY:
                facts.update((VALUE_PRODUCTS, VALUE_GRADES, VALUE_SOURCES))
            facts.update(CHARTS[key][1] for row in rows for key, _, _ in row)
        write_dashboards(admin, write_datasets(admin, public, manager, sorted(facts)), pages)
    else:
        if not options.sync_access:
            write_dashboards(admin, write_datasets(admin, public, manager))
            if not BAWAN:
                write_library_datasets(admin, public, manager)
        sync_dashboard_access(manager, public)
