import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Filter, Megaphone, Plus, Save, Trash2 } from 'lucide-react';
import * as segmentsApi from '../api/segments';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import UnsavedChangesPrompt from '../components/UnsavedChangesPrompt';
import ConditionRow from '../components/segments/ConditionRow';
import SegmentPreview, { PreviewStats } from '../components/segments/SegmentPreview';
import SegmentPatients from '../components/segments/SegmentPatients';
import ExportSegmentButton from '../components/segments/ExportSegmentButton';
import CampaignDialog from '../components/campaigns/CampaignDialog';
import { newCondition, type DraftCondition } from '../components/segments/conditions';
import { MAX_CONDITIONS, filterErrorLabelKey, validateFilter, type SegmentLogic } from '../components/segments/filters';
import { PRESET_KEYS, presetFilter, type PresetKey } from '../components/segments/presets';
import { Alert, Button, Card, Chip, Input, Modal, PageHeader, SegmentedControl, Skeleton, Textarea, buttonClassName, useToast } from '../components/ui';
import { useCurrency } from '../hooks/useCurrency';

/** contracts/ui.md: the preview is asked 400 ms after the last change, and only for a filter the client accepts. */
const PREVIEW_DELAY_MS = 400;
const PATIENTS_PAGE = 25;

interface Draft {
  name: string;
  description: string;
  logic: SegmentLogic;
  conditions: DraftCondition[];
}

const EMPTY_DRAFT: Draft = { name: '', description: '', logic: 'AND', conditions: [] };

const snapshotOf = (draft: Draft) => JSON.stringify(draft);

/** The draft of a saved segment as the builder edits it. */
const draftOf = (segment: segmentsApi.Segment): Draft => ({
  name: segment.name,
  description: segment.description ?? '',
  logic: segment.filters.logic === 'OR' ? 'OR' : 'AND',
  conditions: segment.filters.conditions.map((c) => ({ ...c })),
});

/**
 * 024 US1 / US2 (contracts/ui.md *SegmentBuilder*; MVP v1.19 §14 rules 7–10): the conditions (*Match all / any*, up to 20
 * rows, ready-made starts on a new segment), a live preview of who matches, and — on a saved segment — its patients page
 * by page, *Send campaign* (Segmentation Write + Messages Send — 024 US4; the saved conditions, so unsaved edits are
 * saved first), *Export* and *Delete*. Segmentation Write saves; a Segmentation Read holder sees a saved segment read-only.
 * An invalid row shows its reason and no preview is asked; unsaved edits ask before leaving.
 */
export default function SegmentBuilder() {
  const { id } = useParams<{ id: string }>();
  const savedMode = !!id;
  const { t } = useTranslation();
  const units = useCurrency();
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = usePermissions();
  const canWrite = can('segmentation', 'write');
  const readOnly = savedMode && !canWrite;
  const canCampaign = canWrite && can('messages', 'send');
  const [campaignOpen, setCampaignOpen] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset: resetErrors } = useFieldErrors();

  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [baseline, setBaseline] = useState(snapshotOf(EMPTY_DRAFT));
  const [showDescription, setShowDescription] = useState(false);
  const [options, setOptions] = useState<segmentsApi.Options | null>(null);
  const [detail, setDetail] = useState<segmentsApi.SegmentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(savedMode);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<segmentsApi.Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const bypassRef = useRef(false);

  const dirty = snapshotOf(draft) !== baseline;

  // The organisation's known values for the value pickers (cities, tags, branches, …).
  useEffect(() => {
    let cancelled = false;
    segmentsApi
      .options()
      .then((o) => {
        if (!cancelled) setOptions(o);
      })
      .catch(() => {
        if (!cancelled) setOptions({ cities: [], countries: [], nationalities: [], tags: [], referral_sources: [], genders: [], branches: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** What a saved segment's answer changes: the detail, and (when opened or saved) the draft the builder edits. */
  const applyDetail = useCallback((loaded: segmentsApi.SegmentDetail, resetDraft: boolean) => {
    setDetail(loaded);
    setLoadError(null);
    if (resetDraft) {
      const next = draftOf(loaded);
      setDraft(next);
      setBaseline(snapshotOf(next));
      setShowDescription(!!loaded.description);
    }
  }, []);

  /** A saved segment: evaluated now, its count stored, one page of its patients (`detailLoading` is set by the caller). */
  const loadDetail = useCallback(
    async (page = 1, resetDraft = false) => {
      if (!id) return;
      try {
        applyDetail(await segmentsApi.get(id, { skip: (page - 1) * PATIENTS_PAGE, take: PATIENTS_PAGE }), resetDraft);
      } catch (err) {
        setLoadError(isApiError(err) ? err.message : t('errors.unexpected'));
      } finally {
        setDetailLoading(false);
      }
    },
    [id, t, applyDetail]
  );

  // Opening a saved segment: its first page, and its conditions into the builder.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    segmentsApi
      .get(id, { skip: 0, take: PATIENTS_PAGE })
      .then((loaded) => {
        if (!cancelled) applyDetail(loaded, true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(isApiError(err) ? err.message : t('errors.unexpected'));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, t, applyDetail]);

  const validation = useMemo(() => validateFilter({ logic: draft.logic, conditions: draft.conditions }, { moneyDigits: units.digits }), [draft.logic, draft.conditions, units.digits]);
  const filterKey = validation.ok ? JSON.stringify(validation.filter) : null;
  const savedKey = useMemo(() => {
    if (!detail) return null;
    const result = validateFilter(detail.filters, { moneyDigits: units.digits });
    return result.ok ? JSON.stringify(result.filter) : null;
  }, [detail, units.digits]);
  /** A saved segment whose conditions are unchanged shows its own evaluation (no separate preview). */
  const showingSaved = savedMode && !!detail && filterKey !== null && filterKey === savedKey;

  const rowErrors = useMemo(() => {
    const errors: Record<number, string> = {};
    if (!validation.ok) {
      for (const e of validation.errors) if (e.index !== null && !(e.index in errors)) errors[e.index] = t(filterErrorLabelKey(e), e.params);
    }
    return errors;
  }, [validation, t]);
  const filterLevelError = !validation.ok ? validation.errors.find((e) => e.index === null) : undefined;

  // Live preview: 400 ms after the last change, only for a filter the client accepts (an invalid row sends nothing).
  useEffect(() => {
    if (filterKey === null || showingSaved) return;
    if (savedMode && !detail) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      segmentsApi
        .preview(JSON.parse(filterKey) as segmentsApi.Filter)
        .then((result) => {
          if (cancelled) return;
          setPreview(result);
          setPreviewError(null);
        })
        .catch((err: unknown) => {
          if (!cancelled) setPreviewError(isApiError(err) ? err.message : t('errors.unexpected'));
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filterKey, showingSaved, savedMode, detail, t]);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const setCondition = (index: number, condition: DraftCondition) => {
    clearField(`filters.conditions[${index}]`);
    setDraft((d) => ({ ...d, conditions: d.conditions.map((c, i) => (i === index ? condition : c)) }));
  };

  const removeCondition = (index: number) => {
    resetErrors();
    setDraft((d) => ({ ...d, conditions: d.conditions.filter((_, i) => i !== index) }));
  };

  const addCondition = () => setDraft((d) => (d.conditions.length >= MAX_CONDITIONS ? d : { ...d, conditions: [...d.conditions, newCondition()] }));

  const applyPreset = (key: PresetKey) => {
    const filter = presetFilter(key);
    resetErrors();
    setDraft((d) => ({ ...d, name: d.name.trim() ? d.name : t(`segments.presets.${key}`), logic: filter.logic, conditions: filter.conditions.map((c) => ({ ...c })) }));
  };

  const save = async () => {
    if (!validation.ok) return;
    setSaving(true);
    resetErrors();
    const input: segmentsApi.SegmentInput = { name: draft.name.trim(), description: draft.description.trim() || null, filters: validation.filter };
    try {
      if (id) {
        await segmentsApi.update(id, input);
        toast.show({ variant: 'success', message: t('segments.builder.saved') });
        await loadDetail(1, true);
      } else {
        const created = await segmentsApi.create(input);
        toast.show({ variant: 'success', message: t('segments.builder.saved') });
        bypassRef.current = true;
        setBaseline(snapshotOf(draft));
        navigate(`/marketing/segments/${created.id}`, { replace: true });
      }
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!id) return;
    setDeleting(true);
    try {
      await segmentsApi.remove(id);
      toast.show({ variant: 'success', message: t('segments.list.deleted') });
      bypassRef.current = true;
      navigate('/marketing/segments');
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const title = savedMode ? (detail?.name ?? t('segments.title')) : t('segments.builder.new_title');
  const canSave = canWrite && validation.ok && draft.name.trim().length > 0 && (dirty || !savedMode);

  if (savedMode && loadError && !detail) {
    return (
      <div>
        <PageHeader title={t('segments.title')} icon={<Filter />} />
        <Alert variant="error">{loadError}</Alert>
        <Link to="/marketing/segments" className={buttonClassName({ variant: 'secondary', className: 'mt-ds-4' })}>
          {t('segments.builder.back')}
        </Link>
      </div>
    );
  }

  return (
    <div>
      <UnsavedChangesPrompt when={canWrite && dirty} bypassRef={bypassRef} />
      <PageHeader
        title={title}
        icon={<Filter />}
        subtitle={readOnly ? t('segments.builder.read_only') : undefined}
        actions={
          <>
            <Link to="/marketing/segments" className={buttonClassName({ variant: 'ghost' })}>
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {t('segments.builder.back')}
            </Link>
            {savedMode && detail && canCampaign && (
              <Button variant="secondary" onClick={() => setCampaignOpen(true)} disabled={dirty} title={dirty ? t('campaigns.dialog.save_first') : undefined}>
                <Megaphone className="h-4 w-4" aria-hidden="true" />
                {t('campaigns.send_campaign')}
              </Button>
            )}
            {savedMode && detail && <ExportSegmentButton segment={{ id: detail.id, name: detail.name }} withOption />}
            {savedMode && canWrite && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {t('common.delete')}
              </Button>
            )}
            {canWrite && (
              <Button onClick={() => void save()} isLoading={saving} disabled={!canSave}>
                {!saving && <Save className="h-4 w-4" aria-hidden="true" />}
                {t('segments.builder.save')}
              </Button>
            )}
          </>
        }
      />

      {banner && (
        <Alert variant="error" className="mb-ds-5" onDismiss={resetErrors}>
          {banner}
        </Alert>
      )}

      {savedMode && !detail ? (
        <div className="flex flex-col gap-ds-3" data-testid="segment-loading">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
        </div>
      ) : (
        <Card className="mb-ds-6">
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input
              name="name"
              label={t('segments.name')}
              required
              maxLength={120}
              placeholder={t('segments.builder.name_placeholder')}
              value={draft.name}
              disabled={readOnly}
              error={fieldErrors.name}
              onChange={(e) => {
                clearField('name');
                update({ name: e.target.value });
              }}
            />
            <div className="flex items-end">
              {!showDescription && !readOnly && (
                <Button variant="ghost" onClick={() => setShowDescription(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('segments.builder.add_description')}
                </Button>
              )}
            </div>
          </div>
          {(showDescription || (readOnly && draft.description)) && (
            <div className="mt-ds-4">
              <Textarea
                name="description"
                label={t('segments.description')}
                rows={2}
                maxLength={500}
                value={draft.description}
                disabled={readOnly}
                error={fieldErrors.description}
                onChange={(e) => {
                  clearField('description');
                  update({ description: e.target.value });
                }}
              />
            </div>
          )}

          {!savedMode && !readOnly && (
            <div className="mt-ds-5 flex flex-wrap items-center gap-ds-2" role="group" aria-label={t('segments.presets.title')}>
              <span className="text-sm font-semibold text-text">{t('segments.presets.title')}</span>
              {PRESET_KEYS.map((key) => (
                <Chip key={key} onClick={() => applyPreset(key)}>
                  {t(`segments.presets.${key}`)}
                </Chip>
              ))}
            </div>
          )}

          <div className="mt-ds-5 flex flex-wrap items-center gap-ds-3">
            <SegmentedControl<SegmentLogic>
              name="logic"
              label={t('segments.match')}
              disabled={readOnly}
              value={draft.logic}
              onChange={(v) => update({ logic: v ?? 'AND' })}
              options={[
                { value: 'AND', label: t('segments.match_all') },
                { value: 'OR', label: t('segments.match_any') },
              ]}
            />
          </div>

          <div className="mt-ds-4 flex flex-col gap-ds-3" data-testid="conditions">
            {draft.conditions.length === 0 && <p className="text-md text-text-secondary">{t('segments.no_conditions')}</p>}
            {draft.conditions.map((condition, index) => (
              <ConditionRow
                key={index}
                index={index}
                condition={condition}
                options={options}
                readOnly={readOnly}
                error={rowErrors[index] ?? fieldErrors[`filters.conditions[${index}]`]}
                onChange={(c) => setCondition(index, c)}
                onRemove={() => removeCondition(index)}
              />
            ))}
            {filterLevelError && (
              <p role="alert" className="text-sm text-danger">
                {t(filterErrorLabelKey(filterLevelError), filterLevelError.params)}
              </p>
            )}
          </div>

          {!readOnly && (
            <div className="mt-ds-4 flex flex-wrap items-center gap-ds-3">
              <Button variant="secondary" onClick={addCondition} disabled={draft.conditions.length >= MAX_CONDITIONS}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('segments.add_condition')}
              </Button>
              {draft.conditions.length >= MAX_CONDITIONS && (
                <span className="text-sm text-text-secondary">{t('segments.errors.too_many_conditions', { max: MAX_CONDITIONS })}</span>
              )}
            </div>
          )}
        </Card>
      )}

      {!validation.ok && <Alert variant="warning" className="mb-ds-5">{t('segments.builder.invalid_rows')}</Alert>}
      {previewError && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setPreviewError(null)}>
          {previewError}
        </Alert>
      )}

      {showingSaved && detail ? (
        <>
          <h2 className="mb-ds-3 text-h3 text-text">{t('segments.preview.title')}</h2>
          <PreviewStats count={detail.patients.total} marketing={detail.marketing} />
          <SegmentPatients
            page={detail.patients}
            loading={detailLoading}
            onPageChange={(page) => {
              setDetailLoading(true);
              void loadDetail(page);
            }}
          />
        </>
      ) : (
        (!savedMode || detail) && (
          <>
            <h2 className="mb-ds-3 text-h3 text-text">{t('segments.preview.title')}</h2>
            {savedMode && <p className="mb-ds-3 text-sm text-text-secondary">{t('segments.builder.unsaved_preview')}</p>}
            <SegmentPreview preview={preview} loading={previewLoading} />
          </>
        )
      )}

      {campaignOpen && detail && <CampaignDialog open segment={{ id: detail.id, name: detail.name }} onClose={() => setCampaignOpen(false)} />}

      <Modal
        open={confirmDelete}
        size="sm"
        onClose={() => setConfirmDelete(false)}
        title={t('segments.list.delete_title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void remove()} isLoading={deleting}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">{t('segments.list.delete_message', { name: detail?.name ?? '', interpolation: { escapeValue: false } })}</p>
      </Modal>
    </div>
  );
}
