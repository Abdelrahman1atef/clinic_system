import { useEffect, useMemo, useState } from 'react';
import { patientOptions } from '../../api/clinical-catalog';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';

/**
 * The empty fallback, held once. A `[]` written in the parameter list is a **new array on every render**, and while the fallback list was one of
 * the effect's dependencies the load re-ran after every render: one catalogue read per render, for as long as the form stayed open. On a local
 * installation that spent the API's ceiling of 1200 requests a minute (`RATE_LIMIT_API`) in seconds, and the registration that followed was
 * refused with `errors.too_many_requests` - the limiter doing its job on a loop the screen should never have made.
 */
const NO_DEFAULTS: readonly string[] = [];

/**
 * The suggestions of one catalogue kind. `defaults` is a fallback list a caller may still pass (the chronic conditions keep theirs until
 * they are seeded too); the allergies pass none, because the catalogue is their only source (#534).
 *
 * The load below reads the catalogue and nothing else, and the fallback list is merged into the answer at render time. That is deliberate: it
 * is what makes a caller's fresh array literal harmless, instead of a dependency that turns every render into a request.
 */
export function usePatientCatalogOptions(
  kind: 'allergy' | 'chronic_condition',
  defaults: readonly string[] = NO_DEFAULTS,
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
      const names = new Set<string>();
      for (let page = 1; active; page += 1) {
        const result = await patientOptions(kind, page);
        for (const item of result.items) {
          names.add(`${item.name} / ${item.name_ar}`);
        }
        if (!result.items.length || page * result.limit >= result.total) break;
      }
      if (active) setLoaded({ scope, options: [...names] });
    };
    void load().catch(() => {
      if (active) setLoaded(undefined);
    });
    return () => { active = false; };
  }, [eligible, kind, scope]);

  return useMemo(() => {
    if (!eligible || !loaded || loaded.scope !== scope) return defaults;
    if (defaults.length === 0) return loaded.options;
    const merged = new Set(defaults);
    for (const name of loaded.options) merged.add(name);
    return [...merged];
  }, [defaults, eligible, loaded, scope]);
}
