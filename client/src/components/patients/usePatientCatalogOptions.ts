import { useEffect, useState } from 'react';
import { patientOptions } from '../../api/clinical-catalog';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';

export function usePatientCatalogOptions(
  kind: 'allergy' | 'chronic_condition',
  defaults: string[],
  enabled = true,
) {
  const { can } = usePermissions();
  const eligible = enabled && (can('patients', 'create') || can('patients', 'update'));
  const { user } = useAuth();
  const scope = user && `${user.organization_id}:${user.id}`;
  const [loaded, setLoaded] = useState<{ scope: typeof scope; options: string[] }>();

  useEffect(() => {
    if (!eligible) return;
    let active = true;
    const load = async () => {
      const values = new Set(defaults);
      for (let page = 1; active; page += 1) {
        const result = await patientOptions(kind, page);
        for (const item of result.items) {
          values.add(`${item.name} / ${item.name_ar}`);
        }
        if (!result.items.length || page * result.limit >= result.total) break;
      }
      if (active) setLoaded({ scope, options: [...values] });
    };
    void load().catch(() => {
      if (active) setLoaded(undefined);
    });
    return () => { active = false; };
  }, [defaults, eligible, kind, scope]);

  return eligible && loaded && loaded.scope === scope ? loaded.options : defaults;
}
