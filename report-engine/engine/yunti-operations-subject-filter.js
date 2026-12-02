(() => {
  const businessUnitId = 'NATIVE_FILTER-ops-business_unit';

  function availableValues(catalog, parents) {
    const keys = parents?.length && !parents.includes('全部') ? parents : Object.keys(catalog);
    return new Set(keys.flatMap(key => catalog[key] ?? []));
  }

  window.yuntiOperationsNormalizeFullSelection = function (filter, mask, draft) {
    const catalog = filter?.controlValues?.businessUnitOptions;
    const defaults = catalog
      ? [...availableValues(catalog, draft?.[businessUnitId]?.filterState?.value)]
      : filter?.defaultDataMask?.filterState?.value;
    const selected = mask?.filterState?.value;
    if (!filter?.controlValues?.operationsFullSelectionUnrestricted || !defaults?.length || !Array.isArray(selected)) {
      return mask;
    }
    const values = new Set(selected);
    if (!defaults.every(value => values.has(value))) return mask;
    const { filters, ...extraFormData } = mask.extraFormData ?? {};
    return { ...mask, extraFormData };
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

  window.yuntiOperationsSyncCommerce = function (filters, draft, previousUnits, nextUnits) {
    for (const column of ['merchant', 'book']) {
      const id = 'NATIVE_FILTER-ops-' + column;
      const filter = filters[id];
      const catalog = filter?.controlValues?.businessUnitOptions;
      const mask = draft[id];
      if (!catalog || !mask) continue;
      const previous = availableValues(catalog, previousUnits);
      const next = availableValues(catalog, nextUnits);
      if (previous.size === next.size && [...previous].every(value => next.has(value))) continue;
      const selected = mask.filterState?.value ?? [];
      const selectedSet = new Set(selected);
      const selectedAll = !selected.length || [...previous].every(value => selectedSet.has(value));
      const compatible = selected.filter(value => next.has(value));
      const values = selectedAll || !compatible.length ? [...next] : compatible;
      draft[id] = window.yuntiOperationsNormalizeFullSelection(filter, {
        ...mask,
        filterState: { ...mask.filterState, value: values, label: values.join(', ') },
        extraFormData: { ...mask.extraFormData, filters: [{ col: column, op: 'IN', val: values }] },
      }, { [businessUnitId]: { filterState: { value: nextUnits } } });
    }
  };
})();
