// Pure planning helpers: importable by Node tests without Firebase or network.
export const REPAIR_PAGE_SIZE = 25;
export const REPAIR_PAGE_SIZE_MAX = 50;

export const REPAIR_STATUSES = Object.freeze([
  'Ingresso', 'Diagnosi', 'In Lavorazione', 'Attesa Parti',
  'Riparato', 'Staging', 'Annullato', 'Reso'
]);

export function normalizedPageSize(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0
    ? Math.min(n, REPAIR_PAGE_SIZE_MAX)
    : REPAIR_PAGE_SIZE;
}

export function repairQueryPlan(statusFilter, direction = 'desc') {
  const orderDirection = direction === 'asc' ? 'asc' : 'desc';
  if (statusFilter === 'URGENT') {
    return {filter:'urgent', sortField:'dateIn', orderDirection};
  }
  if (statusFilter === 'TODAY') {
    return {filter:'today', sortField:'dateOut', orderDirection};
  }
  if (typeof statusFilter === 'string' && statusFilter.trim()) {
    return {filter:'status', status:statusFilter, sortField:'dateIn', orderDirection};
  }
  return {filter:'all', sortField:'dateIn', orderDirection};
}

// Today is defined in the user's local timezone, as in the old UI.
// Using setDate() instead of adding 24h correctly handles DST changes.
export function localDayWindow(now = new Date()) {
  const input = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(input.getTime())) throw new TypeError('Invalid date');
  const start = new Date(input.getFullYear(), input.getMonth(), input.getDate());
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return {start, end};
}

// Explicitly distinguish global counts from documents loaded for one page.
export function pageLabel({page, shown, hasNext}) {
  if (!Number.isInteger(page) || page < 1) throw new TypeError('Invalid page');
  return `Pagina ${page} · ${shown} righe caricate${hasNext ? ' · altre disponibili' : ''}`;
}
