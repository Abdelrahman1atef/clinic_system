import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as catalogApi from '../../../api/clinical-catalog';
import * as encountersApi from '../../../api/encounters';
import { isApiError } from '../../../api/client';
import { usePermissions } from '../../../hooks/usePermissions';
import { useToothLabelMode } from '../../../hooks/useToothLabelMode';
import { foldSearchText } from '../../../utils/arabic';
import { ToothPickerDialog } from '../../dental/picker/ToothPickerDialog';
import { TEETH, toothLabel } from '../../dental/teeth';
import { Badge, Button, Card, Combobox, EmptyState, Modal, SegmentedControl, useToast } from '../../ui';
import { FileText } from 'lucide-react';
import { FindingDialog } from '../FindingDialog';
import { TeethNotOnChartError, addToChart } from './addToChart';
import { FindingRow, KIND_VARIANT, namesOf } from './FindingRow';
import { CatalogChecklist } from './CatalogChecklist';

const KIND_ORDER: readonly encountersApi.FindingKind[] = ['diagnosis', 'symptom', 'sign', 'chronic_condition'];
type KindFilter = 'all' | encountersApi.FindingKind;

export interface EncounterFindingsCardProps {
  encounter: encountersApi.EncounterDetail;
  /** The page owns the list; the card hands it an updater (so quick successive saves never overwrite each other). */
  onChange: (update: (rows: encountersApi.Diagnosis[]) => encountersApi.Diagnosis[]) => void;
  /** A finding is being removed — the page confirms and deletes (the remove modal is the page's). */
  onRemove: (finding: encountersApi.Diagnosis) => void;
  /** After a chronic condition was added — the page refreshes the patient's alerts. */
  onChronicSaved?: () => void;
  /** 018: *Add to chart* changed the dental chart — the visit page reloads it in place. */
  onChartChanged?: () => void;
  /** 021 US8: changes whenever the visit's chart was reloaded (e.g. its teeth) — the chart's suggestions are read again. */
  chartKey?: unknown;
  /**
   * 051 (MVP v1.49 §9 rule 16): the kinds this card records and lists — the *Diagnosis* section shows *Signs and symptoms*
   * (`symptom`, `sign`) and *Diagnosis* (`diagnosis`, `chronic_condition`) as two cards. All four when absent.
   */
  kinds?: readonly encountersApi.FindingKind[];
  /** 051: the card's title and its search box's name (default *Findings* / *Search findings*). */
  title?: string;
  searchLabel?: string;
  recordedSummary?: string | null;
  /** 053 (MVP v1.51 §9 rule 16): *Prescribe* on each diagnosis row — opens the *Prescription* section with it linked. */
  onPrescribe?: (finding: encountersApi.Diagnosis) => void;
}

const upsert = (rows: encountersApi.Diagnosis[], row: encountersApi.Diagnosis) =>
  rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];

const suggestionKey = (s: Pick<encountersApi.FindingSuggestion, 'rule_key' | 'tooth_number'>) => `${s.rule_key}|${s.tooth_number}`;

/**
 * 017 (contracts/ui.md §2): the visit's findings — diagnoses, symptoms, signs and chronic conditions — with a bilingual
 * catalogue search (most used on focus), one-click role and certainty, teeth picked on the chart and *Add to chart*.
 * An assistant (record-findings without `encounters:update`) records symptoms and signs only.
 */
export function EncounterFindingsCard({
  encounter, onChange, onRemove, onChronicSaved, onChartChanged, chartKey, kinds = KIND_ORDER, title, searchLabel, recordedSummary, onPrescribe,
}: EncounterFindingsCardProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const toast = useToast();
  const [labelMode] = useToothLabelMode();
  const suggestedId = useId();

  const isOpen = encounter.status === 'in_progress';
  const canDiagnose = isOpen && can('encounters', 'update');
  const canRecord = isOpen && (canDiagnose || can('encounters', 'record_findings'));
  // 051: what the user may record, among the kinds this card holds (an assistant: symptoms and signs only — §9 rule 14).
  const allowed: readonly encountersApi.FindingKind[] = canDiagnose ? KIND_ORDER : canRecord ? ['symptom', 'sign'] : [];
  const writable = allowed.filter((k) => kinds.includes(k));
  const shownKinds = KIND_ORDER.filter((k) => kinds.includes(k));
  const canWriteChart = isOpen && can('dental_chart', 'write');

  const [searchActive, setSearchActive] = useState(false);
  const [showAllOptions, setShowAllOptions] = useState(false);
  const [managementOpen, setManagementOpen] = useState(false);
  const [selectedFilter, setFilter] = useState<KindFilter>('all');
  const filter = writable.length === 1 ? writable[0] : selectedFilter;
  const [dialog, setDialog] = useState<{ open: boolean; finding: encountersApi.Diagnosis | null; kind: encountersApi.FindingKind; name: string }>({
    open: false, finding: null, kind: 'diagnosis', name: '',
  });
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [charting, setCharting] = useState<string | null>(null);
  const [charted, setCharted] = useState<ReadonlySet<string>>(new Set());
  const [pickingFor, setPickingFor] = useState<encountersApi.Diagnosis | null>(null);

  // Every finding of the visit (the primary role and the chart's "already recorded" check read them all); the card lists its own.
  const findings = encounter.diagnoses;
  const listed = findings.filter((f) => kinds.includes(f.kind));
  const hasPrimary = findings.some((f) => f.kind === 'diagnosis' && f.type === 'primary');
  const fail = (err: unknown) => toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });

  // ---- 021 US8 (FR-055, MVP v1.16 §9 rule 22): *Suggested from the chart* ------------------------------------------
  // Read with Encounters Read + Dental Chart Read on an open visit; offered for the kinds the user may record. Nothing is
  // added by itself: *Add* records an ordinary finding with the code and the tooth, *Dismiss* hides it for this visit.
  const canSuggest = isOpen && writable.length > 0 && can('encounters', 'read') && can('dental_chart', 'read');
  const [suggestions, setSuggestions] = useState<encountersApi.FindingSuggestion[]>([]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [suggestionBusy, setSuggestionBusy] = useState<string | null>(null);
  // The visit's findings by code and tooth — a suggestion the visit already has is not shown (the server leaves it out too).
  const recorded = new Set(findings.flatMap((f) => (f.code ? f.tooth_numbers.map((n) => `${f.code!.toUpperCase()}|${n}`) : [])));
  const recordedKey = [...recorded].sort().join(';');

  useEffect(() => {
    if (!canSuggest) return;
    let live = true;
    encountersApi
      .findingSuggestions(encounter.id)
      .then((rows) => live && setSuggestions(rows))
      .catch(() => live && setSuggestions([]));
    return () => {
      live = false;
    };
  }, [canSuggest, encounter.id, recordedKey, chartKey]);

  const shownSuggestions = canSuggest
    ? suggestions.filter(
        (s) => writable.includes(s.catalog_item.kind) && !dismissed.has(suggestionKey(s)) && !recorded.has(`${s.catalog_item.code.toUpperCase()}|${s.tooth_number}`),
      )
    : [];

  const acceptSuggestion = async (s: encountersApi.FindingSuggestion) => {
    setSuggestionBusy(suggestionKey(s));
    try {
      const existing = findings.find((finding) => finding.kind === s.catalog_item.kind && !finding.laterality
        && (finding.catalog_item_id === s.catalog_item.id || finding.code?.toUpperCase() === s.catalog_item.code.toUpperCase()));
      const saved = existing
        ? await encountersApi.updateDiagnosis(existing.id, {
          tooth_numbers: [...new Set([...existing.tooth_numbers, s.tooth_number])],
          expected_updated_at: existing.updated_at,
        })
        : await encountersApi.addDiagnosis(encounter.id, {
          kind: s.catalog_item.kind,
          catalog_item_id: s.catalog_item.id,
          tooth_numbers: [s.tooth_number],
          ...(s.catalog_item.kind === 'diagnosis' && !hasPrimary ? { type: 'primary' as const } : {}),
        });
      onChange((rows) => upsert(rows, saved));
      setSuggestions((list) => list.filter((x) => suggestionKey(x) !== suggestionKey(s)));
    } catch (err) {
      fail(err);
    } finally {
      setSuggestionBusy(null);
    }
  };

  const dismissSuggestion = async (s: encountersApi.FindingSuggestion) => {
    setSuggestionBusy(suggestionKey(s));
    try {
      await encountersApi.dismissFindingSuggestion(encounter.id, { rule_key: s.rule_key, tooth_number: s.tooth_number });
      setDismissed((set) => new Set(set).add(suggestionKey(s)));
    } catch (err) {
      fail(err);
    } finally {
      setSuggestionBusy(null);
    }
  };

  const kindsToSearch = filter === 'all' ? writable : [filter];
  const showCatalogueOnSearchFocus = filter === 'diagnosis' || filter === 'chronic_condition';
  const loadOptions = async (query: string): Promise<catalogApi.CatalogItem[]> => {
    const run = (kind?: encountersApi.FindingKind) => catalogApi.search(query, kind);
    const lists = kindsToSearch.length === KIND_ORDER.length
      ? await run()
      : await Promise.all(kindsToSearch.map((kind) => run(kind))).then((results) => results.flat());
    const seen = new Set<string>();
    return lists.filter((item) => !onThisVisit(item) && !seen.has(item.id) && !!seen.add(item.id));
  };

  const onThisVisit = (item: catalogApi.CatalogItem) => {
    const folded = foldSearchText(item.name);
    const code = item.code?.toUpperCase();
    return findings.find((finding) => finding.kind === item.kind && (
      finding.catalog_item_id === item.id
      || (finding.code && code ? finding.code.toUpperCase() === code : foldSearchText(finding.name) === folded)
    ));
  };

  const pick = async (item: catalogApi.CatalogItem) => {
    const existing = onThisVisit(item);
    if (existing) {
      if (existing.kind === 'chronic_condition' || existing.laterality) {
        setDialog({ open: true, finding: existing, kind: existing.kind, name: existing.name });
      } else {
        setPickingFor(existing);
      }
      return;
    }
    try {
      const saved = await encountersApi.addDiagnosis(encounter.id, {
        kind: item.kind,
        catalog_item_id: item.id,
        // 014 S009-3: the first diagnosis of a visit starts as Primary.
        ...(item.kind === 'diagnosis' && !hasPrimary ? { type: 'primary' as const } : {}),
      });
      onChange((rows) => upsert(rows, saved));
      if (item.kind === 'chronic_condition') onChronicSaved?.();
    } catch (err) {
      fail(err);
    }
  };

  /** One-click role/certainty/teeth: shown at once, rolled back with the server's message when refused. */
  const patch = async (finding: encountersApi.Diagnosis, change: Partial<encountersApi.Diagnosis> & encountersApi.DiagnosisInput) => {
    setSaving((s) => new Set(s).add(finding.id));
    onChange((rows) => rows.map((r) => (r.id === finding.id ? { ...r, ...(change as Partial<encountersApi.Diagnosis>) } : r)));
    try {
      const saved = await encountersApi.updateDiagnosis(finding.id, { ...change, ...(finding.updated_at ? { expected_updated_at: finding.updated_at } : {}) });
      onChange((rows) => upsert(rows, saved));
    } catch (err) {
      onChange((rows) => rows.map((r) => (r.id === finding.id ? finding : r)));
      fail(err);
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(finding.id);
        return next;
      });
    }
  };

  const toChart = async (finding: encountersApi.Diagnosis) => {
    setCharting(finding.id);
    try {
      const result = await addToChart(finding, { patientId: encounter.patient.id, patientDateOfBirth: encounter.patient.date_of_birth, encounterId: encounter.id });
      setCharted((s) => new Set(s).add(finding.id));
      if (result.added > 0) onChartChanged?.();
      toast.show(
        result.added === 0
          ? { variant: 'info', message: t('encounter.findings.already_on_chart') }
          : { variant: 'success', message: t('encounter.findings.added_to_chart_toast') },
      );
    } catch (err) {
      if (err instanceof TeethNotOnChartError) {
        const teeth = err.missing.map((n) => (TEETH.get(n) ? toothLabel(TEETH.get(n)!, labelMode) : String(n))).join(', ');
        toast.show({ variant: 'error', message: t('encounter.findings.not_on_chart', { teeth }) });
      } else {
        fail(err);
      }
    } finally {
      setCharting(null);
    }
  };

  const openFreeText = (name: string) => {
    const kind: encountersApi.FindingKind = filter !== 'all' ? filter : writable.includes('diagnosis') ? 'diagnosis' : writable.includes('symptom') ? 'symptom' : writable[0];
    setDialog({ open: true, finding: null, kind, name });
  };

  const kindOptions: { value: KindFilter; label: string }[] = [
    ...(writable.length > 1 ? [{ value: 'all' as const, label: t('encounter.findings.kind.all') }] : []),
    ...writable.map((k) => ({ value: k, label: t(`encounter.findings.kind.${k}`) })),
  ];

  return (
    <Card title={title ?? t('encounter.findings.title')} compact data-section="findings">
      <div className="flex items-center justify-between gap-ds-3 rounded-sm border border-border bg-surface-subtle px-ds-3 py-ds-2 md:col-span-2">
        <div className="flex min-w-0 items-center gap-ds-2">
          <Badge variant="secondary">{listed.length}</Badge>
          <span className="truncate text-sm text-text-secondary">
            {listed.length > 0 ? t('encounter.findings.title') : recordedSummary || t('encounter.findings.no_findings')}
          </span>
        </div>
        {writable.length > 0 && (
          <Button size="sm" onClick={() => {
            setManagementOpen(true);
            setSearchActive(false);
            setShowAllOptions(false);
          }}>{t('common.manage')}</Button>
        )}
      </div>
      <Modal
        open={managementOpen && !dialog.open && pickingFor === null}
        onClose={() => setManagementOpen(false)}
        title={title ?? t('encounter.findings.title')}
        size="lg"
        confirmClose={false}
      >
      <div className="mb-ds-3 flex justify-end">
        <Button size="sm" variant="secondary" onClick={() => { setSearchActive(false); setShowAllOptions(false); }}>
          {t('common.view')}
        </Button>
      </div>
      <div className="space-y-ds-3 md:col-span-2">
        {!searchActive && shownSuggestions.length > 0 && (
          <section aria-labelledby={suggestedId} className="rounded-sm border border-border bg-surface-subtle p-ds-3">
            <h3 id={suggestedId} className="text-md font-semibold text-text">{t('suggestions.title')}</h3>
            <p className="mb-ds-2 text-sm text-text-secondary">{t('suggestions.hint')}</p>
            <ul className="divide-y divide-border">
              {shownSuggestions.map((s) => {
                const { main, other } = namesOf(s.catalog_item, i18n.language);
                const busy = suggestionBusy === suggestionKey(s);
                return (
                  <li key={suggestionKey(s)} className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1 py-ds-2" data-suggestion={s.rule_key}>
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-ds-2">
                      <span className="font-medium text-text">{t(`suggestions.rules.${s.rule_key}`)}</span>
                      <span className="text-sm text-text-secondary">{t('dental.tooth_panel.title', { label: TEETH.get(s.tooth_number) ? toothLabel(TEETH.get(s.tooth_number)!, labelMode) : String(s.tooth_number) })}</span>
                      <Badge variant="secondary"><span dir="ltr">{s.catalog_item.code}</span></Badge>
                      <span className="text-sm text-text">{main}</span>
                      {other && <span className="text-sm text-text-secondary">{other}</span>}
                    </span>
                    <span className="flex items-center gap-ds-1">
                      <Button size="sm" isLoading={busy} disabled={suggestionBusy !== null && !busy} onClick={() => void acceptSuggestion(s)}>
                        {t('suggestions.add')}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={suggestionBusy !== null} onClick={() => void dismissSuggestion(s)}>
                        {t('suggestions.dismiss')}
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <div
          className="space-y-ds-3"
          onBlurCapture={(event) => {
            const next = event.relatedTarget;
            const remainsInSearch = next instanceof HTMLElement
              && (next.closest('[role="combobox"]') || next.closest('[data-testid="catalog-checklist"]'));
            if (!remainsInSearch) setSearchActive(false);
          }}
        >
          {writable.length > 0 && (
            <div className="space-y-ds-3">
            {kindOptions.length > 1 && (
              <SegmentedControl<KindFilter>
                name={`finding-kind-${suggestedId}`}
                wrap
                aria-label={title ?? t('encounter.findings.title')}
                value={filter}
                onChange={(value) => {
                  if (!value) return;
                  setFilter(value);
                  setSearchActive(false);
                  setShowAllOptions(true);
                }}
                options={kindOptions}
              />
            )}
            <div
              onFocusCapture={() => { setSearchActive(true); setShowAllOptions(showCatalogueOnSearchFocus); }}
              onClickCapture={(event) => {
                if (event.target instanceof HTMLElement && event.target.closest('[role="combobox"]')) {
                  setSearchActive(true);
                  setShowAllOptions(showCatalogueOnSearchFocus);
                }
              }}
            >
            <Combobox<catalogApi.CatalogItem>
              key={filter}
              onExpandedChange={(expanded) => {
                if (expanded) {
                  setSearchActive(true);
                  setShowAllOptions(false);
                }
              }}
              name={`finding-search-${suggestedId}`}
              label={searchLabel ?? t('encounter.findings.search_label')}
              labelHidden
              placeholder={t('encounter.findings.search_placeholder')}
              minChars={1}
              loadOptions={loadOptions}
              getKey={(item) => item.id}
              onSelect={pick}
              footer={(query) => (query.trim() ? { label: t('encounter.findings.add_free_text', { text: query.trim() }), onSelect: () => openFreeText(query.trim()) } : null)}
              renderOption={(item) => {
                const { main, other } = namesOf(item, i18n.language);
                return (
                  <span className="flex flex-wrap items-center gap-ds-2">
                    {item.code && <Badge variant="secondary"><span dir="ltr">{item.code}</span></Badge>}
                    <span className="font-medium">{main}</span>
                    {other && <span className="text-sm text-text-secondary">{other}</span>}
                    {filter === 'all' && <Badge variant={KIND_VARIANT[item.kind]}>{t(`encounter.findings.kind.${item.kind}`)}</Badge>}
                    {onThisVisit(item) && <Badge variant="success">{t('encounter.findings.on_this_visit')}</Badge>}
                  </span>
                );
              }}
            />
            </div>
            </div>
          )}

          {!searchActive && !showAllOptions && (listed.length === 0 ? (
            recordedSummary
              ? <p dir="auto" className="break-words text-sm text-text-secondary">{recordedSummary}</p>
              : <EmptyState icon={<FileText />} title={t('encounter.findings.no_findings')} className="py-ds-4" />
          ) : (
            shownKinds.map((kind) => {
              const rows = listed.filter((f) => f.kind === kind);
              if (rows.length === 0) return null;
              return (
                <section key={kind} aria-labelledby={`findings-${kind}`}>
                  <h3 id={`findings-${kind}`} className="mb-ds-1 text-md font-semibold text-text-secondary">{t(`encounter.findings.groups.${kind}`)}</h3>
                  <ul>
                    {rows.map((f) => (
                      <FindingRow
                        key={f.id}
                        finding={f}
                        editable={writable.includes(f.kind)}
                        saving={saving.has(f.id)}
                        canAddToChart={canWriteChart}
                        addingToChart={charting === f.id}
                        addedToChart={charted.has(f.id)}
                        onRole={(type) => patch(f, { type })}
                        onCertainty={(certainty) => patch(f, { certainty })}
                        onPickTeeth={() => setPickingFor(f)}
                        onAddToChart={() => toChart(f)}
                        onEdit={() => setDialog({ open: true, finding: f, kind: f.kind, name: '' })}
                        onRemove={() => { setManagementOpen(false); onRemove(f); }}
                        onPrescribe={onPrescribe && f.kind === 'diagnosis' ? () => onPrescribe(f) : undefined}
                      />
                    ))}
                  </ul>
                </section>
              );
            })
          ))}
          {showAllOptions && writable.length > 0 && (
            <CatalogChecklist kinds={kindsToSearch} onThisVisit={(item) => !!onThisVisit(item)} onPick={pick} />
          )}
        </div>
      </div>
      </Modal>

      <FindingDialog
        open={dialog.open}
        encounterId={encounter.id}
        patientId={encounter.patient.id}
        patientDateOfBirth={encounter.patient.date_of_birth}
        finding={dialog.finding}
        kind={dialog.kind}
        initialName={dialog.name}
        hasPrimary={hasPrimary}
        onClose={() => setDialog((d) => ({ ...d, open: false }))}
        onSaved={(saved) => {
          const created = !dialog.finding;
          setDialog((d) => ({ ...d, open: false }));
          onChange((rows) => upsert(rows, saved));
          if (created && saved.kind === 'chronic_condition') onChronicSaved?.();
        }}
      />

      <ToothPickerDialog
        open={pickingFor !== null}
        mode="multiple"
        value={pickingFor?.tooth_numbers ?? []}
        patientId={encounter.patient.id}
        patientDateOfBirth={encounter.patient.date_of_birth}
        onCancel={() => setPickingFor(null)}
        onConfirm={(teeth) => {
          const target = pickingFor;
          setPickingFor(null);
          if (target) void patch(target, { tooth_numbers: teeth });
        }}
      />
    </Card>
  );
}

export default EncounterFindingsCard;
