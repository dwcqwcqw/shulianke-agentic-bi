export const watchSpinner = '<span class="watch-spinner" aria-hidden="true"><span></span></span>';

export function showLoading(status, label) {
  status.innerHTML = watchSpinner;
  status.append(label);
}
