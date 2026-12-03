"""Merchant/product association filters shared by read-only reports."""

def row_predicate(products_by_merchant, column):
    if products_by_merchant is None:
        return 'TRUE', []
    clauses, parameters = [], []
    for name, products in products_by_merchant.items():
        if products == ['*']:
            clauses.append('merchant = ?')
            parameters.append(name)
        else:
            clauses.append(f'(merchant = ? AND {column} = ANY(?))')
            parameters.extend([name, products])
    return ('(' + ' OR '.join(clauses) + ')', parameters) if clauses else ('FALSE', [])


def normalize_row_scope(scope, allowed):
    if scope is None:
        return None
    if not isinstance(scope, dict) or not scope or any(name not in allowed for name in scope):
        raise ValueError('Invalid merchant scope')
    if any(not isinstance(products, list) or not products or len(products) > 100 or
           any(not isinstance(product, str) or not 0 < len(product) <= 150 for product in products)
           for products in scope.values()):
        raise ValueError('Invalid product scope')
    return scope


def merchant_products(db, merchants):
    from .finance import FINANCE_PRODUCTS_SQL

    sources = {
        'overview': "SELECT DISTINCT merchant, book AS product FROM traffic_facts WHERE book <> '未知'",
        'payment': 'SELECT DISTINCT merchant, product FROM value_touches WHERE sku IS NOT NULL',
        'settlement': f"""
            SELECT DISTINCT merchant, sold_product AS product
            FROM merchants CROSS JOIN ({FINANCE_PRODUCTS_SQL})
        """,
    }
    identifiers = {label: id for id, label in merchants.items()}
    result = {}
    for section, query in sources.items():
        options = {}
        for merchant, product in db.execute(query + ' ORDER BY 1, 2').fetchall():
            if merchant in identifiers and product:
                options.setdefault(identifiers[merchant], []).append(product)
        result[section] = options
    result['channels'] = result['overview']
    return result
