"""Import the aggregate exports from the 书链数据 Feishu Base."""

import argparse
from collections import Counter
import csv
from datetime import date
from decimal import Decimal
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory

import duckdb

from demo_data import GRADES
from observation import PROFILE_PROVINCES


DATABASE = Path(__file__).with_name('bookln.duckdb')
PLATFORM = 'bookln_platform_daily'
APPLICATION = 'bookln_application_daily'
MONTHLY = 'bookln_platform_monthly'
READERS = 'bookln_reader_daily'
PLACEMENT = 'bookln_placement_daily'
CHANNEL_DAILY = 'bookln_channel_daily'
PROJECT_PROFILE = 'bookln_project_profile'
PROJECT_COVERAGE = 'bookln_project_coverage'
DESCRIPTIONS = {
    PLATFORM: '书链数据／接书应用日活&接书&导流。全平台原始汇总，每天一行。',
    APPLICATION: '书链数据／接书应用日活&接书&导流。每个应用每天一行，不含全平台汇总。',
    MONTHLY: '书链数据／接书应用月活。全平台每月一行，含月活、企微与公众号弹码及导粉。',
    READERS: '书链数据／每日平台做书等数据。来源表读者按学段与学科的每日汇总。',
    PLACEMENT: '书链数据／答案来了每日导粉。每个投放日及计划一行，转化为广告跳转。',
    CHANNEL_DAILY: '每个接书应用的每日大盘规模与 AI 经营项目确认新增企微用户数。',
    PROJECT_PROFILE: 'AI 经营项目新增企微用户按首次进入日期、来源渠道、年级、学科与省份汇总。',
}
PROJECT_FIELDS = ('AI经营项目ID', '企微用户标识', '确认添加日期', '来源渠道', '年级', '学科', '省份')
KNOWN_GRADES = set(GRADES) - {'未知'}
PROVINCE_CODES = {name: code for code, name in PROFILE_PROVINCES}
PROVINCE_ALIASES = {
    '内蒙古自治区': '内蒙古', '新疆维吾尔自治区': '新疆', '西藏自治区': '西藏',
    '宁夏回族自治区': '宁夏', '广西壮族自治区': '广西',
}
READER_COLUMNS = {
    '少儿读者数/万': ('少儿', '综合'),
    '小语读者数/万': ('小学', '语文'),
    '小数读者数/万': ('小学', '数学'),
    '小英读者数/万': ('小学', '英语'),
    '初语读者数/万': ('初中', '语文'),
    '初数读者数/万': ('初中', '数学'),
    '初英读者数/万': ('初中', '英语'),
    '初其他读者数/万': ('初中', '其他'),
    '高中读者数/万': ('高中', '综合'),
}


def read_csv(path, columns, *, aliases=None):
    with path.open(encoding='utf-8-sig', newline='') as file:
        reader = csv.DictReader(file)
        headers = set(reader.fieldnames or ())
        source_fields = {name: (aliases or {}).get(name, name) if name not in headers else name for name in columns}
        absent = {name for name, field in source_fields.items() if field not in headers}
        if absent:
            raise ValueError(f'{path.name} 缺少字段 {", ".join(sorted(absent))}')
        for row in reader:
            yield {name: (row[field] or '').strip() for name, field in source_fields.items()}


def read_rows(folder, name, columns):
    return read_csv(folder / f'书链数据_{name}.csv', columns)


def source_date(value):
    return date.fromisoformat(value.replace('/', '-'))


def amount(value, scale=1):
    if not value:
        return None
    number = Decimal(value.replace(',', '')) * scale
    if number < 0 or number != number.to_integral_value():
        raise ValueError(f'无效的计数字段 {value}')
    return int(number)


def distinct(records, keys):
    seen = {}
    for row in records:
        key = row[:keys]
        if key in seen and seen[key] != row:
            raise ValueError(f'来源记录在业务键 {key} 上有冲突，请核对后刷新。')
        seen[key] = row
    return list(seen.values())


def project_profile_rows(path, channels, start, end):
    first_added = {}
    conflicts = set()
    rows = read_csv(path, PROJECT_FIELDS, aliases={'企微用户标识': '企微好友标识'})
    for line, row in enumerate(rows, 2):
        project, contact, confirmed, channel, grade, subject, province = (row[key] for key in PROJECT_FIELDS)
        if not project or not contact or not confirmed or channel not in channels:
            raise ValueError(f'导粉明细第 {line} 行缺少项目、用户标识、确认日期或可对应的渠道')
        day = source_date(confirmed)
        if day > end:
            raise ValueError(f'导粉明细第 {line} 行的确认日期晚于覆盖结束日')
        province = PROVINCE_ALIASES.get(province, province.removesuffix('特别行政区').removesuffix('省').removesuffix('市'))
        event = (day, channel, grade if grade in KNOWN_GRADES else None,
                 subject if subject and subject != '未知' else None,
                 province if province in PROVINCE_CODES else None, PROVINCE_CODES.get(province))
        previous = first_added.get(contact)
        if previous is None or day < previous[0]:
            first_added[contact] = event
            conflicts.discard(contact)
        elif day == previous[0] and event != previous:
            conflicts.add(contact)
    if conflicts:
        raise ValueError(f'有 {len(conflicts)} 位用户的首次进入记录存在冲突，请先按原始时间或触点核对')
    counts = Counter(event for event in first_added.values() if event[0] >= start)
    return [(*event, count) for event, count in counts.items()]


def preview_profile_rows(applications):
    random = Random(117)
    rates = {channel: random.uniform(.001, .008) for channel in sorted({row[1] for row in applications})}
    if '作文批改' in rates:
        rates['作文批改'] = .024
    provinces = list(PROVINCE_CODES)
    weights = [8, 7, 7, 6, 6, 5, 5, 5, 4, 4, 4, 3, 4, 4, 2, 2] + [1] * (len(provinces) - 16)
    grade_weights = [1, 2, 3, 7, 10, 13, 13, 11, 9, 7, 7, 5, 3, 2, 1]
    subject_bias = {
        '作文批改': '语文', '单词书': '英语', '单词听写': '英语', '口算检查': '数学',
        '口语测评': '英语', '古诗文学习': '语文', '学偏旁': '语文',
        '汉语听写': '语文',
    }
    counts = Counter()
    for day, channel, dau, _, new_uv, _ in sorted(applications):
        size = max(new_uv or 0, (dau or 0) * .03)
        expected = size * rates[channel] * random.uniform(.65, 1.35)
        fans = int(expected) + (random.random() < expected % 1)
        count, remainder = divmod(fans, 4)
        for index in range(4):
            people = count + (index < remainder)
            if people == 0:
                break
            province = random.choices(provinces, weights)[0]
            grade = random.choices(GRADES[:-1], grade_weights)[0]
            if grade.startswith('幼儿'):
                subject = random.choice(('语言', '科学', '艺术'))
            elif grade == '一年级':
                subject = random.choice(('语文', '数学'))
            else:
                subject = subject_bias.get(channel) if random.random() < .76 else None
                subject = subject or random.choice(('语文', '数学', '英语', '科学'))
            counts[day, channel, grade, subject, province, PROVINCE_CODES[province]] += people
    days = [row[0] for row in applications]
    return [(*keys, count) for keys, count in counts.items()], [(min(days), max(days), 'preview')]


def insert_rows(connection, table, rows):
    # Bind columns in bounded batches instead of issuing a statement per row.
    columns = ', '.join('unnest(?)' for _ in rows[0])
    for start in range(0, len(rows), 8192):
        values = list(zip(*rows[start:start + 8192], strict=True))
        connection.execute(f'INSERT INTO {table} SELECT {columns}', values)


def import_exports(folder, destination=DATABASE, *, project_leads=None, coverage=None, preview=False):
    daily = []
    for row in read_rows(folder, '接书应用日活&接书&导流', ('日期', '应用名称', '日活', 'pv', '新增uv', '周同比')):
        if row['日期'] and row['应用名称']:
            daily.append((
                source_date(row['日期']), row['应用名称'], amount(row['日活']),
                amount(row['pv']), amount(row['新增uv']),
                Decimal(row['周同比']) if row['周同比'] else None,
            ))
    daily = distinct(daily, 2)
    platform = [row for row in daily if row[1] == '全平台']
    applications = [row for row in daily if row[1] != '全平台']

    monthly_fields = ('月UV', '书链企微弹码人数', '书链企微导粉数', '书链公众号弹码人数', '书链公众号导粉数')
    monthly = distinct((
        (source_date(row['月份'] + '-01'), row['月份'], *(amount(row[field]) for field in monthly_fields))
        for row in read_rows(folder, '接书应用月活', ('应用名称', '月份', *monthly_fields))
        if row['应用名称'] == '全平台' and row['月份']
    ), 1)
    readers = distinct((
        (source_date(row['日期']), stage, subject, amount(row[field], scale=10000))
        for row in read_rows(folder, '每日平台做书等数据', ('日期', *READER_COLUMNS))
        if row['日期']
        for field, (stage, subject) in READER_COLUMNS.items()
        if row[field]
    ), 3)

    placements = []
    ad_fields = ('投放日期', '计划ID', '广告名称', '展示uv', '转化uv')
    for row in read_rows(folder, '答案来了每日导粉', ad_fields):
        if row['投放日期'] and row['计划ID']:
            target, _, position = row['广告名称'].lstrip('「').partition('」')
            day = source_date(row['投放日期'])
            placements.append((
                day, row['计划ID'], position.lstrip('- ') or row['广告名称'], target,
                day.isoformat(), amount(row['展示uv']), amount(row['转化uv']),
            ))
    placements = distinct(placements, 2)

    channels = {row[1] for row in applications}
    profile, project_coverage = [], []
    if project_leads is not None:
        if coverage is None or coverage[0] > coverage[1]:
            raise ValueError('请提供有效的导粉数据覆盖起止日期')
        profile = project_profile_rows(project_leads, channels, *coverage)
        project_coverage = [(*coverage, 'confirmed')]
    elif destination.exists():
        with duckdb.connect(str(destination), read_only=True) as previous:
            if previous.execute('SELECT 1 FROM information_schema.tables WHERE table_name = ?',
                                [PROJECT_COVERAGE]).fetchone():
                profile = previous.execute(f'SELECT * FROM {PROJECT_PROFILE}').fetchall()
                fields = {row[0] for row in previous.execute(f'DESCRIBE {PROJECT_COVERAGE}').fetchall()}
                source = 'source' if 'source' in fields else "'confirmed'"
                project_coverage = previous.execute(
                    f'SELECT start_date, end_date, {source} FROM {PROJECT_COVERAGE}').fetchall()
        if {row[1] for row in profile} - channels:
            raise ValueError('刷新后的渠道名单缺少已有导粉渠道，请先核对渠道映射')
    if preview:
        if any(row[2] == 'confirmed' for row in project_coverage):
            raise ValueError('已接入项目确认记录，无法生成预览覆盖现有明细')
        profile, project_coverage = preview_profile_rows(applications)

    schemas = (
        (PLATFORM, 'visit_date DATE, application VARCHAR, dau BIGINT, pv BIGINT, new_uv BIGINT, wow DOUBLE', platform),
        (APPLICATION, 'visit_date DATE, application VARCHAR, dau BIGINT, pv BIGINT, new_uv BIGINT, wow DOUBLE', applications),
        (MONTHLY, 'visit_date DATE, stat_month VARCHAR, mau BIGINT, wecom_shown BIGINT, wecom_added BIGINT, '
                  'oa_shown BIGINT, oa_added BIGINT', monthly),
        (READERS, 'visit_date DATE, education_stage VARCHAR, reader_subject VARCHAR, readers BIGINT', readers),
        (PLACEMENT, 'visit_date DATE, plan_id VARCHAR, placement VARCHAR, ad_target VARCHAR, placement_day VARCHAR, '
                    'shown_uv BIGINT, converted_uv BIGINT', placements),
    )
    with TemporaryDirectory(dir=destination.parent, prefix='.bookln-import-') as tmp:
        database = Path(tmp) / destination.name
        with duckdb.connect(str(database)) as connection:
            for name, columns, rows in schemas:
                if not rows:
                    raise ValueError(f'{name} 没有可入库的记录')
                connection.execute(f'CREATE TABLE {name} ({columns})')
                insert_rows(connection, name, rows)
                print(name, *connection.execute(f'SELECT COUNT(*), MIN(visit_date), MAX(visit_date) FROM {name}').fetchone())
            connection.execute(f'''
                CREATE TABLE {PROJECT_PROFILE} (visit_date DATE, application VARCHAR, grade VARCHAR,
                    subject VARCHAR, province VARCHAR, province_code VARCHAR, fans BIGINT);
                CREATE TABLE {PROJECT_COVERAGE} (start_date DATE, end_date DATE, source VARCHAR);
            ''')
            if project_coverage:
                connection.executemany(f'INSERT INTO {PROJECT_COVERAGE} VALUES (?, ?, ?)', project_coverage)
            if profile:
                insert_rows(connection, PROJECT_PROFILE, profile)
            connection.execute(f'''
                CREATE VIEW {CHANNEL_DAILY} AS
                WITH bounds AS (
                    SELECT LEAST(MIN(visit_date), (SELECT start_date FROM {PROJECT_COVERAGE})) AS start_date,
                           GREATEST(MAX(visit_date), (SELECT end_date FROM {PROJECT_COVERAGE})) AS end_date
                    FROM {APPLICATION}
                ), calendar AS (
                    SELECT day::DATE AS visit_date
                    FROM bounds, LATERAL generate_series(start_date, end_date, INTERVAL 1 DAY) AS dates(day)
                ), projects AS (
                    SELECT visit_date, application, SUM(fans) AS fans
                    FROM {PROJECT_PROFILE} GROUP BY visit_date, application
                )
                SELECT calendar.visit_date, channels.application, daily.dau, daily.pv, daily.new_uv,
                       CASE WHEN coverage.start_date IS NOT NULL THEN COALESCE(projects.fans, 0) END AS project_fans
                FROM calendar
                CROSS JOIN (SELECT DISTINCT application FROM {APPLICATION}) AS channels
                LEFT JOIN {APPLICATION} AS daily USING (visit_date, application)
                LEFT JOIN projects USING (visit_date, application)
                LEFT JOIN {PROJECT_COVERAGE} AS coverage
                  ON calendar.visit_date BETWEEN coverage.start_date AND coverage.end_date
            ''')
        database.chmod(0o600)
        database.replace(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exports', type=Path)
    inputs = parser.add_mutually_exclusive_group()
    inputs.add_argument('--project-leads', type=Path)
    inputs.add_argument('--project-preview', action='store_true')
    parser.add_argument('--coverage-start', type=source_date)
    parser.add_argument('--coverage-end', type=source_date)
    args = parser.parse_args()
    supplied = (args.project_leads, args.coverage_start, args.coverage_end)
    if any(supplied) and not all(supplied):
        parser.error('--project-leads、--coverage-start、--coverage-end 需同时提供')
    import_exports(args.exports.expanduser(),
                   project_leads=args.project_leads.expanduser() if args.project_leads else None,
                   coverage=(args.coverage_start, args.coverage_end) if args.project_leads else None,
                   preview=args.project_preview)
