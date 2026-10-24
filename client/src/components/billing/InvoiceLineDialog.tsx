import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import * as servicesApi from '../../api/services';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Input, Modal, Select, Toggle, useToast } from '../ui';

export interface InvoiceLineDialogProps {
  open: boolean;
  invoiceId: string;
  /** The line being edited; `null` adds a new one. */
  item: invoicesApi.InvoiceItem | null;
  onClose: () => void;
  onSaved: () => void;
}

const LINE_KINDS: invoicesApi.LineKind[] = ['consultation', 'procedure', 'medication', 'other'];

interface Form {
  service_id: string;
  description: string;
  quantity: string;
  unit_price: string;
  discount: string;
  line_kind: invoicesApi.LineKind;
  tooth_number: string;
  vat_exempt: boolean;
}

const formOf = (item: invoicesApi.InvoiceItem | null): Form => ({
  service_id: item?.service_id ?? '',
  description: item?.description ?? '',
  quantity: String(item?.quantity ?? 1),
  unit_price: item?.unit_price ?? '0.00',
  discount: item?.discount ?? '0.00',
  line_kind: item?.line_kind ?? 'procedure',
  tooth_number: item?.tooth_number ? String(item.tooth_number) : '',
  vat_exempt: item?.vat_exempt ?? false,
});

/**
 * 022 US2 (contracts/ui.md *Invoice*): add or edit one line of a draft. Picking a price-list service fills the description,
 * price, kind and VAT flag (the server fills what is left blank); the discount cannot exceed the line.
 */
export function InvoiceLineDialog({ open, invoiceId, item, onClose, onSaved }: InvoiceLineDialogProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const toast = useToast();
  const [form, setForm] = useState<Form>(formOf(item));
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setForm(formOf(item));
    let cancelled = false;
    servicesApi
      .list({})
      .then((r) => !cancelled && setServices(r.items))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item]);

  const set = <K extends keyof Form>(field: K, value: Form[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const pickService = (id: string) => {
    const service = services.find((s) => s.id === id);
    setForm((prev) =>
      service
        ? {
            ...prev,
            service_id: id,
            description: i18n.language === 'ar' && service.name_ar ? service.name_ar : service.name,
            unit_price: service.default_price,
            line_kind: service.line_kind ?? 'procedure',
            vat_exempt: service.vat_exempt ?? false,
          }
        : { ...prev, service_id: '' }
    );
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    reset();
    const input: invoicesApi.ItemInput = {
      description: form.description.trim() || undefined,
      service_id: form.service_id || null,
      quantity: Number(form.quantity) || 1,
      unit_price: form.unit_price === '' ? 0 : form.unit_price,
      discount: form.discount === '' ? 0 : form.discount,
      line_kind: form.line_kind,
      tooth_number: form.tooth_number ? Number(form.tooth_number) : null,
      vat_exempt: form.vat_exempt,
    };
    try {
      if (item) await invoicesApi.updateItem(item.id, input);
      else await invoicesApi.addItem(invoiceId, input);
      toast.show({ variant: 'success', message: t('invoice.line_saved') });
      onSaved();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? t('invoice.edit_line') : t('invoice.add_line')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="invoice-line-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="invoice-line-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        <Select
          name="service_id"
          label={t('invoice.from_price_list')}
          value={form.service_id}
          error={fieldErrors.service_id}
          options={[
            { value: '', label: t('invoice.custom_line') },
            ...services.map((s) => ({ value: s.id, label: i18n.language === 'ar' && s.name_ar ? s.name_ar : s.name })),
          ]}
          onChange={(e) => pickService(e.target.value)}
        />
        <Input name="description" label={t('invoice.description')} required maxLength={255} value={form.description} error={fieldErrors.description} onChange={(e) => set('description', e.target.value)} />
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-3">
          <Input name="quantity" label={t('invoice.quantity')} type="number" min="1" step="1" value={form.quantity} error={fieldErrors.quantity} onChange={(e) => set('quantity', e.target.value)} />
          <Input name="unit_price" label={t('invoice.unit_price')} type="number" min="0" step="0.01" inputMode="decimal" value={form.unit_price} error={fieldErrors.unit_price} onChange={(e) => set('unit_price', e.target.value)} />
          {/* 037 (MVP v1.33 §12 rule 30): a line discount is set by Invoices Discount holders only. */}
          {can('invoices', 'discount') && (
            <Input name="discount" label={t('invoice.discount')} type="number" min="0" step="0.01" inputMode="decimal" value={form.discount} error={fieldErrors.discount} onChange={(e) => set('discount', e.target.value)} />
          )}
        </div>
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select
            name="line_kind"
            label={t('invoice.kind')}
            value={form.line_kind}
            error={fieldErrors.line_kind}
            options={LINE_KINDS.map((k) => ({ value: k, label: t(`invoice.line_kind.${k}`) }))}
            onChange={(e) => set('line_kind', e.target.value as invoicesApi.LineKind)}
          />
          <Input name="tooth_number" label={t('invoice.tooth')} type="number" min="1" max="85" step="1" value={form.tooth_number} error={fieldErrors.tooth_number} onChange={(e) => set('tooth_number', e.target.value)} />
        </div>
        <Toggle name="vat_exempt" label={t('invoice.vat_exempt_line')} checked={form.vat_exempt} onChange={(v) => set('vat_exempt', v)} />
      </form>
    </Modal>
  );
}

export default InvoiceLineDialog;
