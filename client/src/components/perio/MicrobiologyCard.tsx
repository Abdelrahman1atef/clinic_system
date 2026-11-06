import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { microbiologyApi, PANEL_CODES, type MicrobiologySample, type PanelCode } from '../../api/microbiology';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { formatDay } from '../../utils/date';
import { Alert, Badge, Button, DetailCard, EmptyState, LIGHT_ISLAND, Modal, Select, lightIslandClassName } from '../ui';
import { MicrobiologyDialog } from './MicrobiologyDialog';

export interface MicrobiologyCardProps {
  patientId: string;
}

const SIZE = 220;
const CENTER = SIZE / 2;
const RADIUS = SIZE / 2 - 24;
const MAX_VALUE = 9;

/** The 12 panel axes, equally spaced around the circle, starting at the top (-90deg) going clockwise. */
const axisPoint = (index: number, total: number, value: number) => {
  const angle = -Math.PI / 2 + (index / total) * 2 * Math.PI;
  const r = (value / MAX_VALUE) * RADIUS;
  return { x: CENTER + r * Math.cos(angle), y: CENTER + r * Math.sin(angle) };
};

const polygonOf = (counts: Partial<Record<PanelCode, number>>) =>
  PANEL_CODES.map((code, i) => axisPoint(i, PANEL_CODES.length, counts[code] ?? 0))
    .map((p) => `${p.x},${p.y}`)
    .join(' ');

/**
 * 021 US15 (FR-096, research R25) — a sample's 12-species counts as a hand-drawn SVG radar chart (no chart
 * library), with a two-sample comparison overlay. Mounted in the hub's *Periodontal* tab.
 */
export function MicrobiologyCard({ patientId }: MicrobiologyCardProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [samples, setSamples] = useState<MicrobiologySample[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // Audit F-005 (D20): the selected sample is corrected or deleted from here.
  const [editing, setEditing] = useState<MicrobiologySample | null>(null);
  const [deleting, setDeleting] = useState<MicrobiologySample | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string>('');
  const [compareId, setCompareId] = useState<string>('');

  const load = useCallback(() => {
    microbiologyApi
      .listForPatient(patientId)
      .then((rows) => {
        setSamples(rows);
        setSelectedId((current) => (rows.some((r) => r.id === current) ? current : (rows[0]?.id ?? '')));
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : null));
  }, [patientId]);

  useEffect(() => {
    if (can('microbiology', 'read')) load();
  }, [load, can]);

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await microbiologyApi.remove(deleting.id);
      setDeleting(null);
      load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  };

  const selected = useMemo(() => samples.find((s) => s.id === selectedId) ?? null, [samples, selectedId]);
  const compare = useMemo(() => samples.find((s) => s.id === compareId) ?? null, [samples, compareId]);

  if (!can('microbiology', 'read')) return null;

  const gridRings = [0.25, 0.5, 0.75, 1];

  return (
    <DetailCard
      title={t('perio.micro.title')}
      actions={
        can('microbiology', 'write') && (
          <Button variant="ghost" size="sm" onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> {t('perio.micro.add')}
          </Button>
        )
      }
    >
      {error && <Alert variant="error">{error}</Alert>}
      {samples.length === 0 ? (
        <EmptyState title={t('perio.micro.empty')} />
      ) : (
        <div className="space-y-ds-3">
          <div className="flex flex-wrap gap-ds-3">
            <Select
              aria-label={t('perio.micro.sample')}
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              options={samples.map((s) => ({ value: s.id, label: s.sample_date }))}
            />
            <Select
              aria-label={t('perio.micro.compare_with')}
              value={compareId}
              onChange={(e) => setCompareId(e.target.value)}
              options={[{ value: '', label: t('perio.micro.no_comparison') }, ...samples.filter((s) => s.id !== selectedId).map((s) => ({ value: s.id, label: s.sample_date }))]}
            />
          </div>

          {selected && (
            <svg
              {...LIGHT_ISLAND}
              className={lightIslandClassName}
              role="img"
              aria-label={t('perio.micro.radar')}
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              width={SIZE}
              height={SIZE}
              data-testid="microbiology-radar"
            >
              {gridRings.map((ring) => (
                <circle key={ring} cx={CENTER} cy={CENTER} r={RADIUS * ring} className="fill-none stroke-border" />
              ))}
              {PANEL_CODES.map((code, i) => {
                const p = axisPoint(i, PANEL_CODES.length, MAX_VALUE);
                return <line key={code} x1={CENTER} y1={CENTER} x2={p.x} y2={p.y} className="stroke-border" />;
              })}
              <polygon points={polygonOf(selected.counts)} className="fill-primary/20 stroke-primary" data-testid="microbiology-radar-primary" />
              {compare && <polygon points={polygonOf(compare.counts)} className="fill-accent/20 stroke-accent" data-testid="microbiology-radar-compare" />}
              {PANEL_CODES.map((code, i) => {
                const p = axisPoint(i, PANEL_CODES.length, MAX_VALUE + 1.3);
                return (
                  <text key={code} x={p.x} y={p.y} textAnchor="middle" className="text-xs fill-text-secondary">
                    {t(`perio.micro.panel.${code}`)}
                  </text>
                );
              })}
            </svg>
          )}

          {selected && can('microbiology', 'write') && (
            <div className="flex gap-ds-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(selected)}>
                <Pencil className="h-4 w-4" aria-hidden="true" /> {t('perio.micro.edit_action')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDeleting(selected)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" /> {t('perio.micro.delete_action')}
              </Button>
            </div>
          )}

          {selected && (
            <dl className="grid grid-cols-2 gap-ds-2 text-sm sm:grid-cols-4">
              {PANEL_CODES.map((code) => (
                <div key={code} className="flex items-center justify-between gap-ds-2">
                  <dt className="text-muted-foreground">{t(`perio.micro.panel.${code}`)}</dt>
                  <dd>
                    <Badge variant={(selected.counts[code] ?? 0) > 0 ? 'warning' : 'neutral'}>{selected.counts[code] ?? 0}</Badge>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      {dialogOpen && (
        <MicrobiologyDialog
          patientId={patientId}
          onClose={() => setDialogOpen(false)}
          onSaved={() => {
            setDialogOpen(false);
            load();
          }}
        />
      )}
      {editing && (
        <MicrobiologyDialog
          patientId={patientId}
          sample={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {deleting && (
        <Modal
          open
          onClose={() => setDeleting(null)}
          title={t('perio.micro.delete_title')}
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>{t('common.cancel')}</Button>
              <Button variant="danger" isLoading={busy} onClick={() => void confirmDelete()}>{t('perio.micro.delete_confirm')}</Button>
            </>
          }
        >
          <p className="text-md text-text">{t('perio.micro.delete_text', { date: formatDay(deleting.sample_date, i18n.language) })}</p>
        </Modal>
      )}
    </DetailCard>
  );
}

export default MicrobiologyCard;
