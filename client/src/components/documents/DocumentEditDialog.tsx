import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import * as encountersApi from '../../api/encounters';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { canSeePrivate, TOOTH_CATEGORIES } from './documents';
import { TeethPicker } from './TeethPicker';
import ToothPickerPanel from '../dental/picker/ToothPickerPanel';
import type { LabelMode } from '../dental/teeth';
import { Checkbox, Modal, SegmentedControl, Select, Input, Button } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface DocumentEditDialogProps {
  open: boolean;
  onClose: () => void;
  document: documentsApi.DocumentDto;
  onSaved: (doc: documentsApi.DocumentDto) => void;
  labelMode?: LabelMode;
  /** 016: presets the *Pick on chart* dentition when the caller has it (unknown → adult). */
  patientDateOfBirth?: string | null;
}

export function DocumentEditDialog({ open, onClose, document: doc, onSaved, labelMode, patientDateOfBirth }: DocumentEditDialogProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const form = useFieldErrors();
  const [category, setCategory] = useState<documentsApi.DocumentCategory>(doc.category);
  const [title, setTitle] = useState(doc.title ?? '');
  const [description, setDescription] = useState(doc.description ?? '');
  const [teeth, setTeeth] = useState<number[]>(doc.tooth_numbers);
  const [isPrivate, setIsPrivate] = useState(doc.is_private);
  const [picking, setPicking] = useState(false);
  const [visitId, setVisitId] = useState(doc.encounter_id ?? '');
  const [visits, setVisits] = useState<encountersApi.EncounterListItem[]>([]);
  const [saving, setSaving] = useState(false);

  const showVisitPicker = can('encounters', 'read');

  useEffect(() => {
    if (!open) return;
    setPicking(false);
    form.reset();
    setCategory(doc.category);
    setTitle(doc.title ?? '');
    setDescription(doc.description ?? '');
    setTeeth(doc.tooth_numbers);
    setIsPrivate(doc.is_private);
    setVisitId(doc.encounter_id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, doc.id]);

  useEffect(() => {
    if (!open || !showVisitPicker) return;
    encountersApi
      .list({ patient_id: doc.patient_id })
      .then((res) => setVisits(res.items.filter((e) => e.status !== 'cancelled')))
      .catch(() => setVisits([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, showVisitPicker, doc.patient_id]);

  const showTeeth = TOOTH_CATEGORIES.includes(category);
  const seePrivate = canSeePrivate(user);

  const submit = async () => {
    setSaving(true);
    form.reset();
    try {
      const updated = await documentsApi.update(doc.id, {
        category,
        title: title || null,
        description: description || null,
        tooth_numbers: showTeeth ? teeth : [],
        is_private: isPrivate,
        ...(showVisitPicker ? { encounter_id: visitId || null } : {}),
      });
      onSaved(updated);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('documents.edit_dialog.title')}
      footer={
        picking ? undefined : (
        <div className="flex justify-end gap-ds-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('documents.actions.cancel')}
          </Button>
          <Button type="button" variant="primary" onClick={submit} isLoading={saving}>
            {t('common.save')}
          </Button>
        </div>
        )
      }
    >
      {picking && (
        <ToothPickerPanel
          mode="multiple"
          value={teeth}
          patientId={doc.patient_id}
          patientDateOfBirth={patientDateOfBirth}
          onConfirm={(numbers) => {
            setTeeth(numbers);
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      <div hidden={picking} className="flex flex-col gap-ds-4">
        <SegmentedControl
          name="edit-category"
          label={t('documents.upload_dialog.category')}
          wrap
          value={category}
          onChange={(value) => value && setCategory(value as documentsApi.DocumentCategory)}
          options={documentsApi.DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: t(`documents.categories.${c}`) }))}
          error={form.fieldErrors.category}
        />
        <Input
          name="edit-title"
          label={t('documents.upload_dialog.file_title')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={form.fieldErrors.title}
        />
        <SuggestedTextarea
          suggestions="document_notes"
          name="edit-description"
          label={t('documents.upload_dialog.description')}
          value={description}
          onValueChange={setDescription}
          error={form.fieldErrors.description}
        />
        {showTeeth && <TeethPicker name="edit-teeth" value={teeth} onChange={setTeeth} labelMode={labelMode} onPickOnChart={() => setPicking(true)} />}
        {showVisitPicker && (
          <Select
            name="edit-visit"
            label={t('documents.upload_dialog.visit')}
            value={visitId}
            onChange={(e) => setVisitId(e.target.value)}
            placeholder={t('documents.upload_dialog.no_visit')}
            options={visits.map((v) => ({ value: v.id, label: v.encounter_number }))}
          />
        )}
        {seePrivate && (
          <Checkbox label={t('documents.upload_dialog.private')} checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
        )}
      </div>
    </Modal>
  );
}
