import masterNrp from '../data/masterNrp.json';
import { UserProfile } from '../types';

const MASTER_NRP_MAP = masterNrp as Record<string, string>;

let cachedMasterProfiles: UserProfile[] | null = null;
let cachedMasterMap: Map<string, UserProfile> | null = null;

/**
 * Returns pre-parsed, in-memory cached profiles for all ~4,200 prajurit from masterNrp.json.
 * Only built and sorted once across the application lifecycle.
 */
export function getCachedMasterNrpProfiles(): { list: UserProfile[]; map: Map<string, UserProfile> } {
  if (!cachedMasterProfiles || !cachedMasterMap) {
    const map = new Map<string, UserProfile>();
    const list: UserProfile[] = [];

    for (const [rawNrp, rawName] of Object.entries(MASTER_NRP_MAP)) {
      const cleanId = String(rawNrp || '').trim();
      if (!cleanId) continue;
      const cleanName = (rawName && String(rawName).trim()) || `Prajurit (${cleanId})`;
      const cleanRank = cleanName.split(' ')[0] || 'Prajurit AU';
      const searchKey = `${cleanName} ${cleanId} TNI AU ${cleanRank}`.toLowerCase();
      const profile: UserProfile = {
        id: cleanId,
        nrp: cleanId,
        name: cleanName,
        rank: cleanRank,
        unit: 'TNI AU',
        avatar: '',
        statusText: 'Terdaftar di Direktori TNI AU',
        isOnline: false,
        searchKey,
      };
      map.set(cleanId, profile);
      list.push(profile);
    }

    // Pre-sort strictly A-Z by name once
    list.sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));

    cachedMasterProfiles = list;
    cachedMasterMap = map;
  }

  return { list: cachedMasterProfiles, map: cachedMasterMap };
}
