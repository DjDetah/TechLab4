import {
  REPAIR_ARCHIVE_MAX_BYTES, createRepairArchive, parseRepairArchive
} from './repairArchiveUtils.js';

// Compatibility with the verified 28/11/2026 Cloud Shell full RAW export.
// Original raw JSON stays unchanged; these are in-memory decoded records.
export const TECHLAB_RAW_FORMAT = 'techlab-firestore-full-raw-v1';

function decodeFirestoreValue(field) {
  if (!field || typeof field !== 'object' || Array.isArray(field)) {
    throw new Error('Campo Firestore RAW non valido.');
  }
  if (Object.prototype.hasOwnProperty.call(field, 'stringValue')) return field.stringValue;
  if (Object.prototype.hasOwnProperty.call(field, 'timestampValue')) return field.timestampValue;
  if (Object.prototype.hasOwnProperty.call(field, 'booleanValue')) return field.booleanValue;
  if (Object.prototype.hasOwnProperty.call(field, 'nullValue')) return null;
  if (Object.prototype.hasOwnProperty.call(field, 'integerValue')) {
    const num = Number(field.integerValue);
    return Number.isSafeInteger(num) ? num : field.integerValue;
  }
  if (Object.prototype.hasOwnProperty.call(field, 'doubleValue')) return Number(field.doubleValue);
  if (Object.prototype.hasOwnProperty.call(field, 'bytesValue')) return field.bytesValue;
  if (Object.prototype.hasOwnProperty.call(field, 'referenceValue')) return field.referenceValue;
  if (Object.prototype.hasOwnProperty.call(field, 'geoPointValue')) return { ...field.geoPointValue };
  if (Object.prototype.hasOwnProperty.call(field, 'arrayValue')) {
    const values = field.arrayValue?.values ?? [];
    if (!Array.isArray(values)) throw new Error('Array Firestore RAW non valido.');
    return values.map(decodeFirestoreValue);
  }
  if (Object.prototype.hasOwnProperty.call(field, 'mapValue')) {
    const values = field.mapValue?.fields ?? {};
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new Error('Mappa Firestore RAW non valida.');
    }
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, decodeFirestoreValue(value)]));
  }
  throw new Error('Tipo Firestore RAW non riconosciuto: esportazione non completa.');
}

function decodeFirestoreDocument(document) {
  if (!document || typeof document.id !== 'string' || !document.id ||
      !document.fields || typeof document.fields !== 'object' || Array.isArray(document.fields)) {
    throw new Error('Documento Firestore RAW senza ID o fields validi.');
  }
  const fields = Object.fromEntries(
    Object.entries(document.fields).map(([key, value]) => [key, decodeFirestoreValue(value)])
  );
  // The document ID always comes from the Firestore document ID, not a field.
  return {...fields, id:document.id};
}

export function normalizeRepairArchive(input) {
  if (typeof input === 'string' && input.length > REPAIR_ARCHIVE_MAX_BYTES) {
    throw new Error('File JSON oltre la soglia di 30 MB.');
  }
  const value = typeof input === 'string' ? JSON.parse(input) : input;
  if (value?.schema) return parseRepairArchive(value);
  if (!value || value.format !== TECHLAB_RAW_FORMAT) {
    throw new Error('Formato JSON non supportato. Usare archivio TechLab completo.');
  }
  const meta = value.meta;
  if (!meta || meta.scopeComplete !== true || meta.collection !== 'repairs' ||
      !Array.isArray(value.documents) ||
      !Number.isInteger(meta.documents) || meta.documents !== value.documents.length ||
      !Number.isFinite(Date.parse(meta.generatedUTC))) {
    throw new Error('Firestore RAW non completo o metadata incoerenti.');
  }
  const rows = value.documents.map(decodeFirestoreDocument);
  const normalized = createRepairArchive(rows, meta.documents, meta.generatedUTC);
  return parseRepairArchive(normalized);
}
