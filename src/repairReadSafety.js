// Pure helpers used by bounded Mobile queries. No Firebase calls here.
export const MOBILE_PAGE_SIZE = 25;

export function mobileIdentities(username, email) {
  return [...new Set([username, email]
    .map(value => String(value || '').trim())
    .filter(Boolean))];
}

export function mergeMobileWorklist(groups) {
  const byId = new Map();
  for (const group of groups) {
    for (const repair of group || []) {
      if (repair && repair.id != null) byId.set(String(repair.id), repair);
    }
  }
  return [...byId.values()].sort((a, b) => {
    const aTime = Date.parse(a.lastUpdate || a.dateIn || '') || 0;
    const bTime = Date.parse(b.lastUpdate || b.dateIn || '') || 0;
    return bTime - aTime;
  });
}
