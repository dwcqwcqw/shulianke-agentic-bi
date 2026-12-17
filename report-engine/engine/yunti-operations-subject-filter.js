(() => {
  const businessUnitId = 'NATIVE_FILTER-ops-business_unit';
  const merchantId = 'NATIVE_FILTER-ops-merchant';

  function availableValues(catalog, parents) {
    const keys = parents?.length && !parents.includes('全部') ? parents : Object.keys(catalog);
    return new Set(keys.flatMap(key => catalog[key] ?? []));
  }

  window.yuntiOperationsNormalizeFullSelection = function (filter, mask, draft) {
    const { businessUnitOptions, merchantLeadProducts } = filter?.controlValues ?? {};
    const parents = draft?.[merchantLeadProducts ? merchantId : businessUnitId]?.filterState?.value;
    const catalog = merchantLeadProducts ?? businessUnitOptions;
    const defaults = catalog ? [...availableValues(catalog, parents)] : filter?.defaultDataMask?.filterState?.value;
    const selected = mask?.filterState?.value;
    if (!filter?.controlValues?.operationsFullSelectionUnrestricted || !defaults?.length || !Array.isArray(selected)) {
      return mask;
    }
    const values = new Set(selected);
    if (!defaults.every(value => values.has(value))) return mask;
    const { filters, ...extraFormData } = mask.extraFormData ?? {};
    return { ...mask, extraFormData };
  };

  window.yuntiOperationsLeadProductRows = function (form, rows) {
    const { merchantLeadProducts, businessUnitOptions, extraFormData } = form;
    if (form.nativeFilterId !== 'NATIVE_FILTER-ops-lead_product' || !merchantLeadProducts) {
      return rows;
    }
    const selected = column => extraFormData?.filters?.find(filter => filter.col === column && filter.op === 'IN')?.val;
    if (!businessUnitOptions) {
      return [...availableValues(merchantLeadProducts, selected('merchant'))].map(lead_product => ({ lead_product }));
    }
    const merchants = new Set(selected('merchant') ?? Object.keys(merchantLeadProducts));
    return [...availableValues(businessUnitOptions, selected('business_unit'))]
      .filter(merchant => merchants.has(merchant))
      .flatMap(merchant => (merchantLeadProducts[merchant] ?? []).map(lead_product => ({ lead_product })));
  };

  window.yuntiOperationsSyncSubjects = function (catalog, subjectDraft, previousGrades, nextGrades) {
    const selected = subjectDraft?.filterState?.value;
    if (!catalog || !selected?.length) return;

    const previous = availableValues(catalog, previousGrades);
    const next = availableValues(catalog, nextGrades);
    if (previous.size === next.size && [...previous].every(subject => next.has(subject))) return;

    const selectedSet = new Set(selected);
    const selectedAll = [...previous].every(subject => selectedSet.has(subject));
    const compatible = selected.filter(subject => next.has(subject));
    const values = selectedAll || !compatible.length ? [...next] : compatible;
    subjectDraft.filterState.value = values.length ? values : null;
    subjectDraft.filterState.label = values.length ? values.join(', ') : undefined;
    subjectDraft.extraFormData = values.length
      ? { filters: [{ col: 'subject', op: 'IN', val: values }] }
      : {};
  };

  function syncChoices(filters, draft, column, parentId, catalog, previousParents, nextParents) {
    const id = 'NATIVE_FILTER-ops-' + column;
    const mask = draft[id];
    if (!catalog || !mask) return;
    const previous = availableValues(catalog, previousParents);
    const next = availableValues(catalog, nextParents);
    if (previous.size === next.size && [...previous].every(value => next.has(value))) return;
    const selected = mask.filterState?.value ?? [];
    const selectedSet = new Set(selected);
    const selectedAll = !selected.length || [...previous].every(value => selectedSet.has(value));
    const compatible = selected.filter(value => next.has(value));
    const values = selectedAll || !compatible.length ? [...next] : compatible;
    draft[id] = window.yuntiOperationsNormalizeFullSelection(filters[id], {
      ...mask,
      filterState: { ...mask.filterState, value: values, label: values.join(', ') },
      extraFormData: { ...mask.extraFormData, filters: [{ col: column, op: 'IN', val: values }] },
    }, { [parentId]: { filterState: { value: nextParents } } });
  }

  window.yuntiOperationsSyncLeadProducts = function (filters, draft, previousMerchants, nextMerchants) {
    const catalog = filters['NATIVE_FILTER-ops-lead_product']?.controlValues?.merchantLeadProducts;
    syncChoices(filters, draft, 'lead_product', merchantId, catalog, previousMerchants, nextMerchants);
  };

  window.yuntiOperationsSyncCommerce = function (filters, draft, previousUnits, nextUnits) {
    const previousMerchants = draft[merchantId]?.filterState?.value;
    for (const column of ['merchant', 'book']) {
      const catalog = filters['NATIVE_FILTER-ops-' + column]?.controlValues?.businessUnitOptions;
      syncChoices(filters, draft, column, businessUnitId, catalog, previousUnits, nextUnits);
    }
    window.yuntiOperationsSyncLeadProducts(filters, draft, previousMerchants, draft[merchantId]?.filterState?.value);
  };
})();
