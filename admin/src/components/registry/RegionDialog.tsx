import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal, Select } from '@clinic/ui';
import * as registryApi from '../../api/registry';
import { BODY_ANCHORS, type BodyRegion } from '../../api/registry';
import { useFieldErrors } from '../../hooks/useFieldErrors';

interface RegionDialogProps {
  open: boolean;
  /** The region being edited, or null to add one. */
  region: BodyRegion | null;
  /** Every region (flat) - the parent choices. */
  all: BodyRegion[];
  onClose: () => void;
  onSaved: () => void;
}

/** The body-region editor: slug (new regions only), names in both languages, the parent, the anchor key the public body map uses. */
export default function RegionDialog({ open, region, all, onClose, onSaved }: RegionDialogProps) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState({ slug: '', name: '', name_ar: '', parent_id: '', anchor_key: '', sort_order: '0' });
  const [busy, setBusy] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const editing = region !== null;

  useEffect(() => {
    if (!open) return;
    setForm(
      region
        ? { slug: region.slug, name: region.name, name_ar: region.name_ar, parent_id: region.parent_id ?? '', anchor_key: region.anchor_key ?? '', sort_order: String(region.sort_order) }
        : { slug: '', name: '', name_ar: '', parent_id: '', anchor_key: '', sort_order: '0' }
    );
    reset();
    // Re-seed only when the dialog opens for a (different) region.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, region?.id]);

  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    clearField(key);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    reset();
    try {
      const common = {
        name: form.name.trim(),
        name_ar: form.name_ar.trim(),
        parent_id: form.parent_id || null,
        anchor_key: form.anchor_key || null,
        sort_order: Number(form.sort_order) || 0,
      };
      if (region) await registryApi.updateRegion(region.id, common);
      else await registryApi.createRegion({ slug: form.slug.trim(), ...common });
      onSaved();
      onClose();
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={editing ? t('registry.regions.edit_title') : t('registry.regions.new_title')}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="region-form" isLoading={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="region-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input name="slug" label={t('registry.slug')} hint={editing ? t('registry.editor.slug_locked') : t('registry.editor.slug_hint')} value={form.slug} disabled={editing} dir="ltr" error={fieldErrors.slug} onChange={(e) => set('slug', e.target.value)} />
        <Input name="name" label={t('registry.editor.name_en')} value={form.name} error={fieldErrors.name} onChange={(e) => set('name', e.target.value)} />
        <Input name="name_ar" label={t('registry.editor.name_ar')} dir="rtl" value={form.name_ar} error={fieldErrors.name_ar} onChange={(e) => set('name_ar', e.target.value)} />
        <Select
          name="parent_id"
          label={t('registry.editor.parent')}
          placeholder={t('registry.regions.no_parent')}
          value={form.parent_id}
          options={all.filter((r) => r.id !== region?.id).map((r) => ({ value: r.id, label: i18n.language === 'ar' ? r.name_ar : r.name }))}
          error={fieldErrors.parent_id}
          onChange={(e) => set('parent_id', e.target.value)}
        />
        <Select
          name="anchor_key"
          label={t('registry.regions.anchor_key')}
          hint={t('registry.regions.anchor_hint')}
          placeholder={t('registry.regions.no_anchor')}
          value={form.anchor_key}
          options={BODY_ANCHORS.map((key) => ({ value: key, label: t(`registry.anchors.${key}`) }))}
          error={fieldErrors.anchor_key}
          onChange={(e) => set('anchor_key', e.target.value)}
        />
        <Input name="sort_order" type="number" min={0} label={t('registry.editor.sort_order')} value={form.sort_order} error={fieldErrors.sort_order} onChange={(e) => set('sort_order', e.target.value)} />
      </form>
    </Modal>
  );
}
