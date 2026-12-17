"""Seed a separate channel database for a publicly accessible demo."""

import argparse
import csv
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory

from bookln_source import READER_COLUMNS, import_exports
from demo_data import CUTOFF, START


CHANNELS = (
    ('拍照批改H5', 430000), ('音频听读', 360000), ('店铺', 105000), ('点读书', 62000),
    ('作文批改', 18000), ('单词书', 23000), ('单词听写', 43000), ('口算检查', 78000),
    ('口语测评', 23000), ('古诗文学习', 16000), ('学偏旁', 5800), ('汉语听写', 21000),
)


def write_rows(directory, name, header, rows):
    with (directory / f'书链数据_{name}.csv').open('w', encoding='utf-8', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(header)
        writer.writerows(rows)


def seed(destination, *, bawan=False):
    random = Random(811 if bawan else 617)
    daily, readers, placements = [], [], []
    months = defaultdict(int)
    start, end = date.fromisoformat(START), date.fromisoformat(CUTOFF)
    for offset in range((end - start).days + 1):
        day = start + timedelta(days=offset)
        weekday_weight = 1.2 if day.weekday() < 5 else 0.75
        growth = .75 + .25 * offset / (end - start).days
        seasonal = 1.12 if day.month in (2, 3, 8, 9) else .88 if day.month in (1, 7) else 1
        values = [int(base * (.61 if bawan else 1) * growth * seasonal * weekday_weight
                      * random.uniform(0.88, 1.12)) for _, base in CHANNELS]
        for (channel, _), users in zip(CHANNELS, values):
            daily.append((day, channel, users, int(users * 3.2), int(users * 0.054), ''))
        total = int(sum(values) * 0.87)
        daily.append((day, '全平台', total, total * 3, int(total * 0.047), ''))
        months[day.strftime('%Y-%m')] += total
        readers.append((day, *(int(total * weight) / 10000 for weight in (0.04, 0.14, 0.19, 0.21, 0.03, 0.06, 0.08, 0.03, 0.03))))
        exposures = int(total * 0.035)
        placements.append((day, f'demo-{offset}', '「AI 经营」- 练习结果页', exposures, int(exposures * 0.21)))

    with TemporaryDirectory(prefix='shulianke-demo-') as folder:
        source = Path(folder)
        write_rows(source, '接书应用日活&接书&导流', ('日期', '应用名称', '日活', 'pv', '新增uv', '周同比'), daily)
        write_rows(source, '接书应用月活', ('应用名称', '月份', '月UV', '书链企微弹码人数', '书链企微导粉数',
                                       '书链公众号弹码人数', '书链公众号导粉数'), (
            ('全平台', month, value // 8, value // 350, value // 2900, value // 430, value // 4400)
            for month, value in months.items()
        ))
        write_rows(source, '每日平台做书等数据', ('日期', *READER_COLUMNS), readers)
        write_rows(source, '答案来了每日导粉', ('投放日期', '计划ID', '广告名称', '展示uv', '转化uv'), placements)
        import_exports(source, destination, preview=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    output = parser.parse_args().output.resolve()
    other = output.with_name('bawan-channels.duckdb')
    if output == other or output.exists() or other.exists():
        parser.error('请提供新的输出文件，现有数据库不会被覆盖。')
    seed(output)
    seed(other, bawan=True)
