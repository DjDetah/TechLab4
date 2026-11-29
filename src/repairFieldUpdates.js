import { canonicalTag } from './repairQueryHelpers.js';

// Only existing metadata edits: never allow status or process-date changes.
const EDITABLE_FIELDS = new Set([
  'tag', 'serial', 'techNotes', 'template', 'priorityClaim', 'replacedParts',
  'assignedTo', 'assignmentHistory'
]);

export function buildRepairFieldPatch(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new TypeError('Modifica lavorazione non valida.');
  }
  const entries = Object.entries(fields);
  if (!entries.length) throw new Error('Nessun campo da modificare.');
  const patch = {};
  for (const [key, value] of entries) {
    if (!EDITABLE_FIELDS.has(key)) {
      throw new Error('Campo non modificabile tramite aggiornamento anagrafico: ' + key);
    }
    patch[key] = value;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'tag')) {
    patch.tagNormalized = canonicalTag(patch.tag);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'serial')) {
    patch.serialNormalized = canonicalTag(patch.serial);
  }
  return patch;
}
