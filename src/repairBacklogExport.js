import { parseRepairArchive, createRepairArchive } from './repairArchiveUtils.js';
import { createCompleteRepairsCsv } from './repairExportUtils.js';

// DR-08/09: closed outcomes are not backlog, including legacy 'Spedito' records.
export const BACKLOG_CLOSED_STATUSES = Object.freeze(['Riparato', 'Spedito', 'Reso', 'Annullato']);
const closed = new Set(BACKLOG_CLOSED_STATUSES);
const knownOpen = new Set(['Ingresso', 'Diagnosi', 'In Lavorazione', 'Attesa Parti', 'In RMA', 'Rientro RMA', 'Staging']);

/**
 * An explicit, complete extraction from the validated full archive.
 * Unknown/empty statuses are included and flagged, never silently dropped.
 * This module performs ZERO database reads.
 */
export function selectTotalBacklog(archive) {
  const source = parseRepairArchive(archive);
  const rows = source.repairs.filter(repair => !closed.has(repair.status));
  const unknownStatuses = [...new Set(rows
    .filter(repair => !knownOpen.has(repair.status))
    .map(repair => String(repair.status ?? '(stato assente)')))].sort();
  return {
    archive: createRepairArchive(rows, rows.length, source.generatedAt),
    sourceRecordCount: source.recordCount,
    backlogRecordCount: rows.length,
    unknownStatuses
  };
}

export function createTotalBacklogCsv(archive) {
  const selected = selectTotalBacklog(archive);
  return {
    ...selected,
    csv: createCompleteRepairsCsv(selected.archive, { spreadsheetSafe: true })
  };
}
