import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowRightLeft, Mail, MapPin, Pencil, Plus, ExternalLink } from 'lucide-react';
import {
  Alert, Badge, Button, PageHeader, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast,
} from '@clinic/ui';
import * as registryApi from '../api/registry';
import * as plansApi from '../api/plans';
import * as leadsApi from '../api/leads';
import type { BodyRegion, Specialty, SpecialtyStatus } from '../api/registry';
import type { ModuleInfo } from '../api/plans';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import SpecialtyEditor from '../components/registry/SpecialtyEditor';
import StatusDialog from '../components/registry/StatusDialog';
import RegionDialog from '../components/registry/RegionDialog';
import { specialtyOnSite } from '../utils/public-site';

const VARIANT: Record<SpecialtyStatus, 'success' | 'warning' | 'info' | 'neutral' | 'danger'> = {
  available: 'success', partial: 'warning', beta: 'info', in_development: 'info', planned: 'neutral', requested: 'neutral', declined: 'danger',
};

const flattenSpecialties = (rows: Specialty[]): Specialty[] => rows.flatMap((s) => [s, ...flattenSpecialties(s.children ?? [])]);
const flattenRegions = (rows: BodyRegion[]): BodyRegion[] => rows.flatMap((r) => [r, ...flattenRegions(r.children ?? [])]);

/**
 * 028 US11 (contracts/ui.md *Specialties*, MVP v1.23 §26 G1–G4): the specialty registry as a tree under its body regions -
 * status chip, an *inconsistent* flag when the module keys do not match the module registry, the ratings. Owners (`registry:write`)
 * add and edit a specialty (drawer, names / coverage in both languages), change its status with a note, and edit the body
 * regions; everyone else reads. A specialty with several body regions appears under its first one.
 */
export default function Specialties() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const canWrite = can('registry:write');
  const ar = i18n.language === 'ar';
  const [tree, setTree] = useState<Specialty[] | null>(null);
  const [regions, setRegions] = useState<BodyRegion[]>([]);
  const [modules, setModules] = useState<ModuleInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Specialty | 'new' | null>(null);
  const [statusFor, setStatusFor] = useState<Specialty | null>(null);
  const [regionDialog, setRegionDialog] = useState<BodyRegion | 'new' | null>(null);

  const load = useCallback(async () => {
    try {
      const [specialties, regionTree, mods] = await Promise.all([registryApi.specialties(), registryApi.regions(), plansApi.modules().catch(() => [] as ModuleInfo[])]);
      setTree(specialties);
      setRegions(regionTree);
      setModules(mods);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const flatRegions = useMemo(() => flattenRegions(regions), [regions]);
  const flat = useMemo(() => flattenSpecialties(tree ?? []), [tree]);
  const nameOf = (x: { name: string; name_ar: string }) => (ar ? x.name_ar : x.name);

  /** FR-048: tell the leads who asked to hear about this specialty (beta / available only; each is told once per status). */
  const notify = async (s: Specialty) => {
    try {
      const { sent } = await leadsApi.notifyRequesters(s.id);
      toast.show({ variant: 'success', message: t('registry.notified', { count: sent }) });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  };

  /** Rows in display order: a heading per body region, then its specialties with sub-specialties indented. */
  const groups = useMemo(() => {
    const byRegion = new Map<string, Specialty[]>();
    const loose: Specialty[] = [];
    const place = (s: Specialty, into: Specialty[]) => into.push(s);
    for (const s of tree ?? []) {
      const key = s.body_region_ids.find((id) => flatRegions.some((r) => r.id === id));
      if (key) place(s, byRegion.get(key) ?? byRegion.set(key, []).get(key)!);
      else place(s, loose);
    }
    const rows = flatRegions.filter((r) => byRegion.has(r.id)).map((r) => ({ id: r.id, title: nameOf(r), items: byRegion.get(r.id)! }));
    if (loose.length > 0) rows.push({ id: 'none', title: t('registry.no_region'), items: loose });
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, flatRegions, ar, t]);

  const rating = (value: number | null) => (value === null ? t('registry.not_rated') : `${value}/5`);

  const renderRow = (s: Specialty, depth: number): ReactNode[] => [
    <TableRow openOnClick key={s.id} data-testid={`specialty-${s.slug}`}>
      <TableCell>
        <div style={{ paddingInlineStart: `${depth * 1.25}rem` }}>
          <div>{nameOf(s)}</div>
          <span dir="ltr" className="text-sm text-text-secondary">{s.slug}</span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-ds-2">
          <Badge variant={VARIANT[s.status]}>{t(`registry.statuses.${s.status}`)}</Badge>
          {s.inconsistent && (
            <Badge variant="danger">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              {t('registry.inconsistent')}
            </Badge>
          )}
        </div>
      </TableCell>
      <TableCell className="text-sm text-text-secondary">
        <span dir="ltr">{s.module_keys.length === 0 ? t('registry.no_modules') : s.module_keys.join(', ')}</span>
        {s.status !== 'declined' && specialtyOnSite(s.slug) && (
          <a href={specialtyOnSite(s.slug)!} target="_blank" rel="noreferrer" className="ms-ds-2 inline-flex items-center gap-ds-1 text-sm text-primary hover:underline">
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            {t('registry.view_on_site')}
          </a>
        )}
      </TableCell>
      <TableCell className="text-sm text-text-secondary">
        {t('registry.editor.fit_rating')}: {rating(s.fit_rating)} · {t('registry.editor.market_rating')}: {rating(s.market_rating)} · {t('registry.editor.risk_rating')}: {rating(s.risk_rating)}
      </TableCell>
      {canWrite && (
        <TableCell align="end">
          <TableActions>
            <Button data-row-details size="sm" variant="secondary" onClick={() => setEditing(s)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {t('registry.edit')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setStatusFor(s)}>
              <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
              {t('registry.status.change')}
            </Button>
            {(s.status === 'beta' || s.status === 'available') && (
              <Button size="sm" variant="secondary" onClick={() => void notify(s)}>
                <Mail className="h-4 w-4" aria-hidden="true" />
                {t('registry.notify')}
              </Button>
            )}
          </TableActions>
        </TableCell>
      )}
    </TableRow>,
    ...(s.children ?? []).flatMap((child) => renderRow(child, depth + 1)),
  ];

  const columns = canWrite ? 5 : 4;

  return (
    <>
      <PageHeader
        title={t('registry.title')}
        subtitle={t('registry.subtitle')}
        actions={
          canWrite && (
            <div className="flex flex-wrap gap-ds-3">
              <Button variant="secondary" onClick={() => setRegionDialog('new')}>
                <MapPin className="h-4 w-4" aria-hidden="true" />
                {t('registry.regions.new')}
              </Button>
              <Button onClick={() => setEditing('new')}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('registry.new')}
              </Button>
            </div>
          )
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {!tree && !error && <Skeleton variant="block" className="h-64" />}
      {tree && (
        <>
          <TableCard title={t('registry.table_title')}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('registry.specialty')}</TableHeaderCell>
                  <TableHeaderCell>{t('registry.status.label')}</TableHeaderCell>
                  <TableHeaderCell>{t('registry.editor.modules')}</TableHeaderCell>
                  <TableHeaderCell>{t('registry.editor.ratings')}</TableHeaderCell>
                  {canWrite && <TableHeaderCell align="end">{t('plans.actions')}</TableHeaderCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {tree.length === 0 && <TableEmpty colSpan={columns} message={t('registry.empty')} />}
                {groups.map((group) => (
                  <GroupRows key={group.id} title={group.title} colSpan={columns}>
                    {group.items.flatMap((s) => renderRow(s, 0))}
                  </GroupRows>
                ))}
              </TableBody>
            </Table>
          </TableCard>

          <TableCard title={t('registry.regions.title')} className="mt-ds-5">
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('registry.regions.region')}</TableHeaderCell>
                  <TableHeaderCell>{t('registry.slug')}</TableHeaderCell>
                  <TableHeaderCell>{t('registry.regions.anchor_key')}</TableHeaderCell>
                  {canWrite && <TableHeaderCell align="end">{t('plans.actions')}</TableHeaderCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {flatRegions.length === 0 && <TableEmpty colSpan={canWrite ? 4 : 3} message={t('registry.regions.empty')} />}
                {flatRegions.map((r) => (
                  <TableRow openOnClick key={r.id} data-testid={`region-${r.slug}`}>
                    <TableCell>{nameOf(r)}</TableCell>
                    <TableCell><span dir="ltr" className="text-sm">{r.slug}</span></TableCell>
                    <TableCell><span dir="ltr" className="text-sm text-text-secondary">{r.anchor_key ?? '—'}</span></TableCell>
                    {canWrite && (
                      <TableCell align="end">
                        <TableActions>
                          <Button data-row-details size="sm" variant="secondary" onClick={() => setRegionDialog(r)}>
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                            {t('registry.edit')}
                          </Button>
                        </TableActions>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </>
      )}

      <SpecialtyEditor
        open={editing !== null}
        specialty={editing === 'new' ? null : editing}
        regions={regions}
        all={flat}
        modules={modules}
        onClose={() => setEditing(null)}
        onSaved={() => {
          toast.show({ variant: 'success', message: t('registry.saved') });
          void load();
        }}
      />
      <StatusDialog
        specialty={statusFor}
        onClose={() => setStatusFor(null)}
        onSaved={() => {
          setStatusFor(null);
          toast.show({ variant: 'success', message: t('registry.status.done') });
          void load();
        }}
      />
      <RegionDialog
        open={regionDialog !== null}
        region={regionDialog === 'new' ? null : regionDialog}
        all={flatRegions}
        onClose={() => setRegionDialog(null)}
        onSaved={() => {
          toast.show({ variant: 'success', message: t('registry.regions.saved') });
          void load();
        }}
      />
    </>
  );
}

/** A heading row followed by the rows of its group. */
function GroupRows({ title, colSpan, children }: { title: string; colSpan: number; children: ReactNode }) {
  return (
    <>
      <TableRow>
        <TableCell colSpan={colSpan} className="bg-surface-subtle text-sm font-semibold text-text-secondary">
          {title}
        </TableCell>
      </TableRow>
      {children}
    </>
  );
}
