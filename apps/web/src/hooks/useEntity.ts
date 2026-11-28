import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/local';
import { useSession } from '../sync/session';

/** The legal entity currently selected through the sync scope (first code). */
export function useEntity() {
  const { scope } = useSession();
  const code = scope.split(',')[0] || 'ENT_001';
  const entity = useLiveQuery(() => db.entities.get(code), [code]);
  return { code, entity, base: entity?.baseCurrency ?? 'USD' };
}
