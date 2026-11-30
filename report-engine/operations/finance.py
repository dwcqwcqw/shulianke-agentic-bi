"""Sales and partner settlement ledger for the local report."""

from demo_data import REFUND_POST_DAYS

FINANCE_LEDGER = 'finance_ledger_facts'

# The local dataset has order events but no source attribution or contracts.
# These fixture sources are assigned to the friend, so all their orders share
# the same acquisition source. The agreed rate is attached to the original order.
PREVIEW_SOURCES = (
    (0, '自有流量', '自有', '音频', '0.00'),
    (1, '自有流量', '自有', '拍照批改', '0.00'),
    (2, '合作流量', '合作教辅集团甲', '教辅图书扫码', '0.50'),
    (3, '合作流量', '合作教辅集团乙', '教辅图书扫码', '0.50'),
)
SOURCE_ROWS = ', '.join(f"({slot}, '{kind}', '{owner}', '{channel}', {rate})"
                        for slot, kind, owner, channel, rate in PREVIEW_SOURCES)

FINANCE_LEDGER_SQL = f"""
WITH attributed_orders AS (
    SELECT 'F-' || LEFT(SHA256(o.order_id), 12) AS order_ref,
           o.pay_day AS order_day, o.paid, o.refund,
           source.source_kind, source.source_owner, source.source_channel, source.source_rate,
           CASE WHEN draw(o.order_id, 'finance-product') < .25 THEN '图书'
                WHEN draw(o.order_id, 'finance-product') < .45 THEN '学习 App 订阅'
                ELSE '学习课程' END AS sold_category,
           CASE sold_category WHEN '图书' THEN
                    CASE WHEN draw(o.order_id, 'finance-book') < .5 THEN '学科同步练习册' ELSE '阶段提升训练册' END
                WHEN '学习 App 订阅' THEN
                    CASE WHEN draw(o.order_id, 'finance-app') < .5 THEN '词汇学习月订阅' ELSE '智能练习季订阅' END
                ELSE o.product END AS sold_product
    FROM order_facts o
    JOIN (VALUES {SOURCE_ROWS}) AS source(slot, source_kind, source_owner, source_channel, source_rate)
      ON source.slot = hash(o.visitor_id || ':finance-source') % {len(PREVIEW_SOURCES)}
), adjustments AS (
    SELECT *,
           CASE WHEN refund > 0 THEN refund
                WHEN draw(order_ref, 'after-sales-refund') < .025 THEN ROUND(paid * .25, 2)
                ELSE 0 END AS sales_refunded,
           CASE WHEN sold_category = '图书' AND sales_refunded = 0 AND draw(order_ref, 'exchange') < .12
                THEN CASE hash(order_ref || ':exchange-delta') % 3 WHEN 0 THEN 12 WHEN 1 THEN -9 ELSE 0 END
                END AS exchange_difference
    FROM attributed_orders
), events AS (
    SELECT a.*, e.posted_on, e.event_seq, e.event_kind, e.cash_delta::DECIMAL(12,2) AS cash_delta
    FROM adjustments a
    CROSS JOIN LATERAL (VALUES
       (order_day, 1, '销售收款', paid),
       (order_day + {REFUND_POST_DAYS}, 2, '退款', -NULLIF(sales_refunded, 0)),
       (order_day + 6, 3,
        CASE WHEN exchange_difference > 0 THEN '换货补款'
             WHEN exchange_difference < 0 THEN '换货退款' ELSE '同价换货' END,
        exchange_difference)
    ) e(posted_on, event_seq, event_kind, cash_delta)
    WHERE e.cash_delta IS NOT NULL AND e.posted_on <= cutoff()
), running AS (
    SELECT *,
           SUM(cash_delta) OVER (PARTITION BY order_ref ORDER BY posted_on, event_seq ROWS UNBOUNDED PRECEDING) AS order_net,
           date_trunc('month', posted_on)::DATE + CASE WHEN day(posted_on) >= 16 THEN 15 ELSE 0 END AS period_start,
           CASE WHEN day(posted_on) <= 15 THEN date_trunc('month', posted_on)::DATE + 15
                ELSE last_day(posted_on) + 1 END AS period_end
    FROM events
), ledger AS (
    SELECT *,
           ROUND(order_net * source_rate, 2) - ROUND((order_net - cash_delta) * source_rate, 2) AS partner_share,
           CASE WHEN source_kind = '自有流量' THEN NULL
                WHEN cutoff() >= period_end + 11 THEN '已结算'
                WHEN cutoff() >= period_end + 3 THEN '待结算' ELSE '待出账' END AS finance_status
    FROM running
)
SELECT posted_on::TIMESTAMP AS visit_date, strftime(posted_on, '%Y-%m-%d') AS finance_posting_day,
       order_ref, event_kind, source_kind, source_owner, source_channel, source_rate, sold_category, sold_product,
       strftime(period_start, '%Y-%m-%d') AS finance_period,
       CASE WHEN source_kind = '合作流量' THEN strftime(period_start, '%Y%m%d') || '-' || source_owner END AS finance_bill,
       finance_status,
       CASE WHEN event_kind = '销售收款' THEN cash_delta ELSE 0 END AS sales_received,
       CASE WHEN event_kind = '退款' THEN -cash_delta ELSE 0 END AS sales_refund,
       CASE WHEN event_seq = 3 THEN cash_delta ELSE 0 END AS sales_exchange,
       cash_delta AS net_sales, partner_share, cash_delta - partner_share AS platform_retained,
       CASE WHEN finance_status = '已结算' THEN partner_share ELSE 0 END AS partner_settled,
       CASE WHEN finance_status = '待结算' THEN partner_share ELSE 0 END AS partner_pending,
       CASE WHEN finance_status = '待出账' THEN partner_share ELSE 0 END AS partner_unbilled
FROM ledger
"""
