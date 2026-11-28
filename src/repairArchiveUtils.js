// Pure, offline-safe contracts for an explicitly requested complete archive.
export const REPAIR_ARCHIVE_SCHEMA = 'techlab-repairs-archive-v1';
export const REPAIR_ARCHIVE_PAGE_SIZE = 200;
export const REPAIR_ARCHIVE_MAX_DOCUMENTS = 6000;
export const REPAIR_ARCHIVE_MAX_BYTES = 30 * 1024 * 1024;

export function assertRepairArchiveBudget(count, max = REPAIR_ARCHIVE_MAX_DOCUMENTS) {
  if (!Number.isInteger(count) || count < 0) throw new Error('Conteggio archivio non valido.');
  if (!Number.isInteger(max) || max < 1) throw new Error('Limite archivio non valido.');
  if (count > max) throw new Error(`Archivio di ${count} righe superiore al limite di sicurezza (${max}). Esportazione interrotta prima della scansione.`);
  return count;
}

export function createRepairArchive(repairs, expectedCount = repairs?.length, generatedAt = new Date().toISOString()) {
  if (!Array.isArray(repairs)) throw new Error('Archivio: elenco lavorazioni non valido.');
  assertRepairArchiveBudget(repairs.length);
  if (expectedCount !== repairs.length) throw new Error('Archivio non completo: quantità caricata diversa dal totale. Riprova in un momento stabile.');
  if (!Number.isFinite(Date.parse(generatedAt))) throw new Error('Archivio: data esportazione non valida.');
  return {
    schema: REPAIR_ARCHIVE_SCHEMA,
    generatedAt,
    expectedCount,
    recordCount: repairs.length,
    repairs
  };
}

export function parseRepairArchive(content) {
  if (typeof content === 'string' && content.length > REPAIR_ARCHIVE_MAX_BYTES) throw new Error('File oltre il limite massimo di 30 MB.');
  const value = typeof content === 'string' ? JSON.parse(content) : content;
  if (!value || value.schema !== REPAIR_ARCHIVE_SCHEMA ||
      !Array.isArray(value.repairs) || !Number.isFinite(Date.parse(value.generatedAt))) {
    throw new Error('Formato non valido: serve un archivio TechLab completo, versione 1.');
  }
  assertRepairArchiveBudget(value.repairs.length);
  if (value.recordCount !== value.repairs.length || value.expectedCount !== value.repairs.length) {
    throw new Error('Archivio incompleto o conteggi non corrispondenti.');
  }
  const seen = new Set();
  for (const record of value.repairs) {
    if (!record || typeof record !== 'object' || !record.id || typeof record.id !== 'string' || seen.has(record.id)) {
      throw new Error('Archivio con ID mancanti o duplicati.');
    }
    seen.add(record.id);
  }
  return value;
}

export function archiveAgeMinutes(archive, now = new Date()) {
  const delta = now.getTime() - Date.parse(archive?.generatedAt);
  if (!Number.isFinite(delta) || delta < -60_000) return Infinity;
  return Math.max(0, delta / 60000);
}
