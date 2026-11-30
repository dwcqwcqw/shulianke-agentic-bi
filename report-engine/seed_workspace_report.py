"""Register the default workspace's saved charts and public teaching datasets."""

import json
from pathlib import Path

import duckdb
from superset import db
from superset.app import create_app


ROOT = Path(__file__).resolve().parent / 'workspace-report'
TABLES = {
    'cleaned_sales_data': ('order_date', ()),
    'wb_health_population': ('year', ('SP_POP_TOTL', 'SP_RUR_TOTL_ZS', 'SP_DYN_LE00_IN')),
}


def seed(app):
    path = ROOT / 'public-atlas.duckdb'
    charts = json.loads((ROOT / 'charts.json').read_text(encoding='utf-8'))
    with app.app_context(), duckdb.connect(str(path), read_only=True) as data:
        from superset.connectors.sqla.models import SqlaTable, SqlMetric, TableColumn
        from superset.models.core import Database
        from superset.models.slice import Slice

        manager = app.appbuilder.sm
        owner = manager.find_user(username='codex_superset')
        public = manager.find_role(app.config['AUTH_ROLE_PUBLIC'])
        database = db.session.query(Database).filter_by(database_name='公开数据图表图鉴').one_or_none()
        if database is None:
            database = Database(database_name='公开数据图表图鉴', sqlalchemy_uri=f'duckdb:///{path}',
                                extra=json.dumps({'engine_params': {'connect_args': {'read_only': True}}}))
            db.session.add(database)
            db.session.flush()

        datasets = {}
        for table, (date, metrics) in TABLES.items():
            dataset = db.session.query(SqlaTable).filter_by(database_id=database.id, table_name=table).one_or_none()
            if dataset is None:
                dataset = SqlaTable(table_name=table, database=database, owners=[owner], main_dttm_col=date,
                                    description='公开教学样本，用于展示图表。')
                dataset.columns = [TableColumn(column_name=name, type=kind, is_dttm=name == date,
                                               filterable=True, groupby=True, is_active=True)
                                   for name, kind, *_ in data.execute(f'DESCRIBE {table}').fetchall()]
                dataset.metrics = [SqlMetric(metric_name='count', expression='COUNT(*)')]
                dataset.metrics.extend(SqlMetric(metric_name=f'sum__{column}', expression=f'SUM("{column}")')
                                       for column in metrics)
                db.session.add(dataset)
                db.session.flush()
            permission = manager.find_permission_view_menu('datasource_access', dataset.perm)
            if permission is None:
                permission = manager.add_permission_view_menu('datasource_access', dataset.perm)
            if permission not in public.permissions:
                public.permissions.append(permission)
            datasets[table] = dataset

        for chart in charts:
            dataset = datasets[chart['table']]
            form = {**chart['form'], 'datasource': f'{dataset.id}__table'}
            saved = db.session.get(Slice, chart['id'])
            name = f"公开数据图表图鉴 · {chart['title']}"
            if saved is None:
                saved = Slice(id=chart['id'], slice_name=name, owners=[owner], datasource_type='table')
                db.session.add(saved)
            elif saved.slice_name != name:
                raise ValueError(f"Saved chart ID {chart['id']} is already in use")
            saved.datasource_id = dataset.id
            saved.viz_type = chart['viz_type']
            saved.description = chart['caption']
            saved.params = json.dumps(form, ensure_ascii=False)
        db.session.commit()


if __name__ == '__main__':
    seed(create_app())
