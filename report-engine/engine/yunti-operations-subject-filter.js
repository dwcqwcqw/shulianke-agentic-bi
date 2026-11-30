(() => {
  function availableSubjects(catalog, grades) {
    const gradeList = grades?.length ? grades : Object.keys(catalog);
    return new Set(gradeList.flatMap(grade => catalog[grade] ?? []));
  }

  window.yuntiOperationsNormalizeFullSelection = function (filter, mask) {
    const defaults = filter?.defaultDataMask?.filterState?.value;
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

    const previous = availableSubjects(catalog, previousGrades);
    const next = availableSubjects(catalog, nextGrades);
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
})();
