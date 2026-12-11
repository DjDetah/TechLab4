import { parseRepairArchive } from './repairArchiveUtils.js';

// Full CSV output is derived only from a validated JSON archive.
// No Firestore reads, filtering, date rewriting or event deduplication.
export const COMPLETE_REPAIR_HEADERS = Object.freeze([
  'ID Lavorazione', 'Tag', 'Categoria', 'Modello', 'Seriale', 'Stato',
  'Data Ingresso UTC', 'Data Inizio Lavorazione UTC',
  'Data Inizio Staging UTC', 'Data Attesa Parti UTC',
  'Data Ripresa Lavorazione UTC', 'Data Rientro RMA UTC',
  'Data Chiusura UTC', 'Guasto Dichiarato', 'Rientro da Staging',
  'Diagnosi / Note Tecnico', 'Ricambi Utilizzati',
  'Assegnato A', 'Storico Assegnazioni JSON',
  'Urgente', 'Alimentatore', 'Dettagli RMA JSON', 'Staging JSON',
  'Cronologia Stati (Stato:Data)'
]);
export const COMPLETE_TIMELINE_HEADERS = Object.freeze([
  'ID Lavorazione', 'Progressivo Evento', 'Stato Evento',
  'Data Evento UTC', 'Dettagli Evento JSON'
]);

function csvCell(value, spreadsheetSafe = false) {
  const original = value == null ? '' : String(value);
  // Prevent formulas in a CSV being evaluated when opened in Excel.
  // This changes only the exported CSV display, never original Firestore data.
  const text = spreadsheetSafe && /^[\\s\\u0000-\\u001f]*[=+\\-@]/.test(original)
    ? "'" + original : original;
  return '"' + text.replace(/"/g, '""') + '"';
}
function createCsv(headers, rows, { spreadsheetSafe = false } = {}) {
  const lines = [headers.map(value => csvCell(value, spreadsheetSafe)).join(';')];
  for (const row of rows) {
    if (row.length !== headers.length) throw new Error('CSV: numero colonne non coerente.');
    lines.push(row.map(value => csvCell(value, spreadsheetSafe)).join(';'));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
function isoTimestamp(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'string') return value;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : '';
  if (typeof value?.toDate === 'function') return isoTimestamp(value.toDate());
  if (typeof value === 'object' && Number.isFinite(value.seconds)) {
    return new Date(value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6)).toISOString();
  }
  return String(value);
}
function nestedJson(value) {
  return value == null ? '' : JSON.stringify(value);
}
function timelineOf(repair) {
  if (repair.timeline == null) return [];
  if (!Array.isArray(repair.timeline)) throw new Error('Cronologia non valida per ID lavorazione: ' + repair.id);
  return repair.timeline;
}
function completeRows(archive) {
  return parseRepairArchive(archive).repairs;
}

export function createCompleteRepairsCsv(archive, options = {}) {
  const repairs = completeRows(archive);
  return createCsv(COMPLETE_REPAIR_HEADERS, repairs.map(repair => {
    const timeline = timelineOf(repair);
    const firstStaging = timeline.find(entry => entry?.status === 'Staging');
    return [
      repair.id, repair.tag, repair.category, repair.model, repair.serial,
      repair.status, isoTimestamp(repair.dateIn), isoTimestamp(repair.dateStart),
      isoTimestamp(firstStaging?.date), isoTimestamp(repair.datePartsMissing),
      isoTimestamp(repair.dateResume), isoTimestamp(repair.dateRmaReturn),
      isoTimestamp(repair.dateOut), repair.faultDeclared,
      repair.stagingReturn ? 'SI' : 'NO', repair.techNotes,
      Array.isArray(repair.replacedParts) ? repair.replacedParts.join(' | ') : nestedJson(repair.replacedParts),
      repair.assignedTo, nestedJson(repair.assignmentHistory),
      repair.priorityClaim ? 'SI' : 'NO', repair.hasPowerSupply ? 'SI' : 'NO',
      nestedJson(repair.rmaInfo), nestedJson(repair.staging),
      timeline.map(event => String(event?.status || '') + ' (' + isoTimestamp(event?.date) + ')').join(' -> ')
    ];
  }), options);
}

export function createCompleteTimelineCsv(archive) {
  const repairs = completeRows(archive);
  const rows = [];
  for (const repair of repairs) {
    timelineOf(repair).forEach((event, index) => rows.push([
      repair.id, index + 1, event?.status || '', isoTimestamp(event?.date), nestedJson(event)
    ]));
  }
  return createCsv(COMPLETE_TIMELINE_HEADERS, rows);
}

export function countTimelineEvents(archive) {
  return completeRows(archive).reduce((count, repair) => count + timelineOf(repair).length, 0);
}
