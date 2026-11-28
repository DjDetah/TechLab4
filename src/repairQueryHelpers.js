// Helpers puri: nessun accesso al database in questo modulo.
export function canonicalTag(tag) {
  return String(tag ?? '').trim().toUpperCase();
}

export function legacyTagVariants(tag) {
  const raw = String(tag ?? '').trim();
  return [...new Set([raw, raw.toUpperCase(), raw.toLowerCase()])].filter(Boolean);
}

export function matchTagCaseInsensitive(repair, tag) {
  return canonicalTag(repair?.tag) === canonicalTag(tag);
}

export function uniqueRepairsById(repairs) {
  const out = new Map();
  for (const repair of repairs) if (repair?.id) out.set(repair.id, repair);
  return [...out.values()];
}
