/**
 * TechLab write-time metrics: pure data model only.
 * Does not connect to Firestore or perform any writes.
 * A future trusted writer must reconcile a per-repair ledger and bucket totals
 * atomically. Never invoke this on every UI render.
 */
export const METRICS_SCHEMA = 'techlab-metrics-v1';
export const METRICS_TIME_ZONE = 'Europe/Rome';

export const OPERATIONAL_STATUSES = Object.freeze([
  'Ingresso', 'Diagnosi', 'In Lavorazione', 'Attesa Parti',
  'In RMA', 'Rientro RMA', 'Staging'
]);
export const LEGACY_BACKLOG_STATUSES = Object.freeze([
  'Ingresso', 'In Lavorazione', 'Attesa Parti', 'Staging'
]);
const KNOWN_STATUSES = new Set([
  ...OPERATIONAL_STATUSES, 'Riparato', 'Spedito', 'Reso', 'Annullato'
]);
const COMPLETED_STATUSES = new Set(['Riparato', 'Spedito']);
const dayFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: METRICS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});

function asDate(value) {
  if (value == null || value === '') return null;
  let date;
  if (value instanceof Date) date = value;
  else if (typeof value?.toDate === 'function') date = value.toDate();
  else if (typeof value === 'object' && Number.isFinite(value.seconds)) {
    date = new Date(value.seconds * 1000 + Math.trunc((value.nanoseconds || 0) / 1e6));
  } else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
}

export function romeDay(value) {
  const date = asDate(value);
  if (!date) return null;
  const parts = Object.fromEntries(dayFormatter.formatToParts(date)
    .filter(part => ['day', 'month', 'year'].includes(part.type))
    .map(part => [part.type, part.value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function dimension(value, fallback = 'Non indicato') {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const text = value.trim().replace(/\s+/g, ' ');
  // Deliberately bucket overly long values to keep bounded Firestore IDs.
  return text.length <= 80 ? text : 'Altro (etichetta lunga)';
}
function bucket(...parts) {
  return parts.map((part, index) => index === 0 ? part : encodeURIComponent(String(part))).join('|');
}
function add(out, key, weight = 1) {
  if (!Number.isFinite(weight) || weight < 0 || !Number.isSafeInteger(weight))
    throw new Error('Metrica non numerica o fuori intervallo.');
  out[key] = (out[key] || 0) + weight;
  if (!Number.isSafeInteger(out[key])) throw new Error('Metrica numericamente fuori intervallo.');
}

/** Current-state contribution of exactly one repair. No personal data in bucket names. */
export function projectRepair(repair) {
  if (!repair) return {};
  if (typeof repair !== 'object' || Array.isArray(repair)) throw new TypeError('Lavorazione non valida');
  const counts = {};
  const status = dimension(repair.status);
  const category = dimension(repair.category);
  const model = dimension(repair.model);
  add(counts, 'total');
  add(counts, bucket('status', status));
  add(counts, bucket('category', category));
  add(counts, bucket('model', model));
  if (repair.priorityClaim === true) add(counts, 'urgent');
  if (!KNOWN_STATUSES.has(status)) add(counts, 'quality|unknown-status');
  if (LEGACY_BACKLOG_STATUSES.includes(status)) add(counts, 'backlog|legacy');
  if (OPERATIONAL_STATUSES.includes(status)) add(counts, 'backlog|operational');

  const arrival = asDate(repair.dateIn);
  const arrivalDay = romeDay(arrival);
  if (arrivalDay) {
    add(counts, bucket('day', arrivalDay, 'entered'));
    add(counts, bucket('day', arrivalDay, 'enteredCategory', category));
    add(counts, bucket('month', arrivalDay.slice(0, 7), 'entered'));
  } else add(counts, 'quality|missing-date-in');

  if (COMPLETED_STATUSES.has(status)) {
    const closed = asDate(repair.dateOut);
    const closedDay = romeDay(closed);
    if (!closedDay) {
      add(counts, 'quality|completed-without-date-out');
    } else {
      add(counts, bucket('day', closedDay, 'completed'));
      add(counts, bucket('day', closedDay, 'completedCategory', category));
      add(counts, bucket('month', closedDay.slice(0, 7), 'completed'));
      const duration = arrival ? closed.getTime() - arrival.getTime() : NaN;
      if (Number.isSafeInteger(duration) && duration >= 0) {
        add(counts, bucket('month', closedDay.slice(0, 7), 'completedDurationCount'));
        add(counts, bucket('month', closedDay.slice(0, 7), 'completedDurationMs'), duration);
      } else add(counts, 'quality|invalid-completion-duration');
    }
  }
  return counts;
}

function assertProjection(projection) {
  if (!projection || typeof projection !== 'object' || Array.isArray(projection))
    throw new TypeError('Proiezione aggregata non valida');
  for (const [key, value] of Object.entries(projection)) {
    if (!key || !Number.isSafeInteger(value) || value < 0)
      throw new Error('Bucket aggregato non valido');
  }
}

/** Delta to apply in an atomic transaction; negative deltas remove old contribution. */
export function diffRepairProjection(previous = {}, next = {}) {
  assertProjection(previous);
  assertProjection(next);
  const delta = {};
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    const difference = (next[key] || 0) - (previous[key] || 0);
    if (difference !== 0) delta[key] = difference;
  }
  return Object.fromEntries(Object.entries(delta).sort(([a], [b]) => a.localeCompare(b)));
}

// Exact RFC3339, nanosecond precision. The adapter must use Firestore's
// authoritative updateTime, never a client clock or millisecond Date.now().
const VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z$/;
function checkVersion(version) {
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version) || !Number.isFinite(Date.parse(version)))
    throw new Error('Versione Firestore non valida: attesa updateTime RFC3339 con 9 decimali UTC');
}

/**
 * Evaluates out-of-order/duplicate triggers using a per-repair saved projection.
 * It does NOT write. A trusted backend transaction must serialize the ledger and
 * buckets; atomicity, authorization and contention handling are not implemented.
 */
export function planRepairReconciliation(savedLedger, nextRepair, firestoreUpdateTime) {
  checkVersion(firestoreUpdateTime);
  if (savedLedger != null) {
    if (savedLedger.schema !== METRICS_SCHEMA) throw new Error('Schema ledger incompatibile');
    checkVersion(savedLedger.version);
    assertProjection(savedLedger.projection);
    if (firestoreUpdateTime < savedLedger.version)
      return { action: 'stale', delta: {}, nextLedger: savedLedger };
  }
  const projected = projectRepair(nextRepair);
  const previous = savedLedger?.projection || {};
  if (savedLedger && firestoreUpdateTime === savedLedger.version) {
    if (Object.keys(diffRepairProjection(previous, projected)).length)
      throw new Error('Stessa versione con contenuto differente: blocco di consistenza');
    return { action: 'duplicate', delta: {}, nextLedger: savedLedger };
  }
  return {
    action: 'apply',
    delta: diffRepairProjection(previous, projected),
    nextLedger: { schema: METRICS_SCHEMA, version: firestoreUpdateTime, projection: projected }
  };
}
