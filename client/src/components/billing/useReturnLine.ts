import { useEffect, useState } from 'react';
import * as invoicesApi from '../../api/invoices';

export interface ReturnLine {
  invoice: invoicesApi.Invoice | null;
  loading: boolean;
  /** The invoice line of the service, once read - `null` while loading or when the invoice cannot be read here. */
  line: invoicesApi.InvoiceItem | null;
  /** The line's total with VAT in the clinic's units, or `null` when unknown. */
  total: number | null;
  /**
   * The insurer's amount is worth asking for: the line has an insurer share (true too while the line is unknown, so a user who cannot
   * read the invoice is never denied the field - the server checks the figures anyway).
   */
  insurerShown: boolean;
}

/**
 * v1.63.8 (§12 rule 44): the invoice line a return is about - read when a return dialog opens, to show the amount at stake and to ask for the
 * insurer's share only when there is one. `by` says whether `id` is the service (procedure) or the invoice line itself.
 */
export const useReturnLine = (open: boolean, invoiceId: string | undefined, by: 'procedure' | 'item', id: string | undefined): ReturnLine => {
  const load = open && invoiceId && id ? `${invoiceId}:${by}:${id}` : null;
  const [resolved, setResolved] = useState<{ key: string; invoice: invoicesApi.Invoice | null } | null>(null);

  useEffect(() => {
    if (!load || !invoiceId) return;
    let live = true;
    invoicesApi
      .get(invoiceId)
      .then((full) => {
        if (live) setResolved({ key: load, invoice: full });
      })
      .catch(() => {
        if (live) setResolved({ key: load, invoice: null });
      });
    return () => {
      live = false;
    };
  }, [load, invoiceId]);

  const invoice = load && resolved?.key === load ? resolved.invoice : null;
  const line = invoice?.items.find((item) => (by === 'procedure' ? item.procedure_id === id : item.id === id)) ?? null;
  const total = line ? Number(line.patient_share) + Number(line.patient_tax) + Number(line.insurer_share) + Number(line.insurer_tax) : null;
  const insurerShown = line ? Number(line.insurer_share) + Number(line.insurer_tax) > 0 : true;
  return { invoice, line, total, insurerShown, loading: load !== null && resolved?.key !== load };
};
