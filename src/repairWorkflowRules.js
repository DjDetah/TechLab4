import { canonicalTag } from './repairQueryHelpers.js';

/**
 * TechLab QA domain rules, DR-01...DR-18 (first executable slice).
 * Pure functions: no Firestore connection, no mutation of legacy records.
 */
export const TERMINAL_STATUSES = Object.freeze(['Riparato', 'Spedito', 'Reso', 'Annullato']);
const TERMINAL = new Set(TERMINAL_STATUSES);
export const STATUS_TRANSITIONS = Object.freeze({
  Ingresso: ['Diagnosi', 'Annullato', 'Reso'],
  Diagnosi: ['In Lavorazione', 'Annullato', 'Reso'],
  'In Lavorazione': ['Attesa Parti', 'Staging', 'In RMA', 'Riparato', 'Reso'],
  'Attesa Parti': ['In Lavorazione', 'Reso'],
  'In RMA': ['Rientro RMA', 'Reso'],
  'Rientro RMA': ['In Lavorazione', 'Reso'],
  Staging: ['In Lavorazione', 'Riparato', 'Reso']
});

export const isRepairClosed = repair => TERMINAL.has(repair?.status);
export const isRepairActive = repair => Boolean(repair) && !isRepairClosed(repair);
export const isRepairCompleted = repair => ['Riparato', 'Spedito'].includes(repair?.status);

export function assertStatusTransition(repair, nextStatus, reason = '') {
  if (!repair || !repair.status) throw new Error('Lavorazione o stato iniziale mancante.');
  if (repair.status === nextStatus) return false; // Safe retry, never a timeline event.
  if (nextStatus === 'Spedito') throw new Error('DR-09: la spedizione è un evento logistico, non uno stato.');
  if (isRepairClosed(repair)) throw new Error('DR-10: la lavorazione è conclusa; aprire una nuova scheda.');
  if (!STATUS_TRANSITIONS[repair.status]?.includes(nextStatus))
    throw new Error('Transizione non consentita: ' + repair.status + ' → ' + nextStatus);
  if (['Annullato', 'Reso'].includes(nextStatus) && !String(reason).trim())
    throw new Error('DR-08: motivazione obbligatoria per Reso o Annullato.');
  return true;
}

/** Only process-date fields to stamp with an authoritative server clock. */
export function getProcessDateFields(repair, nextStatus) {
  if (!assertStatusTransition(repair, nextStatus,
    ['Annullato', 'Reso'].includes(nextStatus) ? 'validated-by-caller' : '')) return [];
  if (nextStatus === 'In Lavorazione') {
    if (repair.status === 'Diagnosi')
      return repair.dateStart ? [] : ['dateStart'];
    if (['Attesa Parti', 'Rientro RMA', 'Staging'].includes(repair.status))
      return ['dateResume'];
  }
  if (nextStatus === 'Attesa Parti') return ['datePartsMissing'];
  if (nextStatus === 'Rientro RMA') return ['dateRmaReturn'];
  if (nextStatus === 'Riparato') return repair.dateOut ? [] : ['dateOut'];
  return [];
}

export function evaluateIdentityCollision({ tag, serial, tagMatches = [], serialMatches = [] }) {
  const normalizedTag = canonicalTag(tag);
  const normalizedSerial = canonicalTag(serial);
  if (!normalizedTag) throw new Error('TAG Asset obbligatorio.');
  const tagHistory = tagMatches.filter(r => canonicalTag(r.tag) === normalizedTag);
  const serialHistory = normalizedSerial
    ? serialMatches.filter(r => canonicalTag(r.serial) === normalizedSerial)
    : [];
  const activeTag = tagHistory.find(isRepairActive) || null;
  const otherTagBySerial = serialHistory.filter(r => canonicalTag(r.tag) !== normalizedTag);
  const activeSerial = otherTagBySerial.find(isRepairActive) || null;
  const serialDiscordance = normalizedSerial
    ? tagHistory.find(r => canonicalTag(r.serial) && canonicalTag(r.serial) !== normalizedSerial) || null
    : null;
  return {
    activeTag, activeSerial, serialDiscordance,
    priorOtherTag: otherTagBySerial[0] || null,
    requiresReason: Boolean(serialDiscordance || otherTagBySerial.length),
    tagHistoryCount: tagHistory.length
  };
}

/** Current ready stock is a distinct metric from completed repairs (DR-11/12). */
export function computeReadyAssets(repairs) {
  const byTag = new Map();
  for (const repair of repairs || []) {
    const tag = canonicalTag(repair.tag);
    if (!tag) continue;
    const group = byTag.get(tag) || [];
    group.push(repair);
    byTag.set(tag, group);
  }
  const ready = [];
  for (const [tag, records] of byTag.entries()) {
    if (records.some(isRepairActive)) continue;
    const latest = [...records].sort((a, b) =>
      new Date(b.dateIn || 0).getTime() - new Date(a.dateIn || 0).getTime())[0];
    if (latest?.status === 'Riparato' && !latest.dateShipped) ready.push({ tag, repairId: latest.id });
  }
  return ready;
}

function asMilliseconds(value) {
  if (value == null || value === '') return NaN;
  if (typeof value?.toDate === 'function') return value.toDate().getTime();
  if (typeof value === 'object' && Number.isFinite(value.seconds))
    return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : NaN;
}

const BUCKET_BY_STATUS = Object.freeze({
  Diagnosi: 'operationalHours',
  'In Lavorazione': 'operationalHours',
  'Attesa Parti': 'waitingPartsHours',
  'In RMA': 'rmaHours',
  Staging: 'stagingHours'
});

/**
 * DR-16/17: strict calendar-hour totals. Never silently repair ambiguous legacy timeline.
 * Only records with a valid ordered event sequence are included.
 */
export function calculateRepairDurations(repair, now = new Date()) {
  const invalid = reason => ({ valid: false, reason });
  const start = asMilliseconds(repair?.dateIn);
  const end = isRepairCompleted(repair) ? asMilliseconds(repair.dateOut) : asMilliseconds(now);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
    return invalid('dateIn/dateOut mancanti o incoerenti');
  if (!Array.isArray(repair?.timeline) || !repair.timeline.length)
    return invalid('cronologia assente');
  let previousTime = start;
  let previousStatus = 'Ingresso';
  const sums = { operationalHours: 0, waitingPartsHours: 0, rmaHours: 0, stagingHours: 0, otherHours: 0 };
  for (const entry of repair.timeline) {
    const time = asMilliseconds(entry?.date);
    if (!Number.isFinite(time) || time < previousTime || time > end)
      return invalid('evento con data mancante, non ordinata o successiva alla chiusura');
    if (!entry.status || entry.status === previousStatus)
      return invalid('transizione duplicata o stato mancante');
    const bucket = BUCKET_BY_STATUS[previousStatus] || 'otherHours';
    sums[bucket] += (time - previousTime) / 3600000;
    previousStatus = entry.status;
    previousTime = time;
  }
  if (isRepairCompleted(repair) && !['Riparato', 'Spedito'].includes(previousStatus))
    return invalid('completamento privo di evento finale');
  sums[BUCKET_BY_STATUS[previousStatus] || 'otherHours'] += (end - previousTime) / 3600000;
  const all = Object.values(sums).reduce((a, b) => a + b, 0);
  return {
    valid: true,
    totalHours: (end - start) / 3600000,
    ...sums,
    reconciliationGapHours: Math.abs(all - (end - start) / 3600000)
  };
}
