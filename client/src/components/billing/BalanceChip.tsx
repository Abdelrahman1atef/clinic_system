import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, Wallet } from 'lucide-react';
import type { Balance } from '../../api/patients';
import { formatMoney } from '../../utils/money';
import { Chip, Popover, cn } from '../ui';

export interface BalanceChipProps {
  balance: Balance;
  /** The organisation's currency when the balance carries none. */
  currency: string;
  language: string;
  /** Opens the hub's *Billing* tab. */
  onOpen: () => void;
}

/**
 * 022 US5 (contracts/ui.md *Hub header*; MVP v1.17 §12 rule 24): what the patient owes, in the header — red while it
 * is above zero. Pressing it opens the *Billing* tab; what the insurers still owe sits behind an info button (the kit
 * has no tooltip, so it is a `Popover`). A credit due to the patient (rule 20: a credit note on a share already paid) gets
 * its own chip beside it, opening the same tab — it never lowers what is owed.
 */
export function BalanceChip({ balance, currency, language, onOpen }: BalanceChipProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const money = (value: string) => formatMoney(value, balance.currency ?? currency, language);
  const owes = Number(balance.outstanding) > 0;
  const insurer = Number(balance.insurer_pending) > 0;
  const credit = Number(balance.credit_due) > 0;
  // Final walk 2026-10-23: *Owes SAR 0.00* read as a debt — at zero the chip says so (it still opens the Billing tab).
  const label = owes ? t('billing.chip', { amount: money(balance.outstanding) }) : t('billing.chip_clear');
  const creditLabel = t('billing.credit_due_chip', { amount: money(balance.credit_due) });

  return (
    <>
      <Chip
        aria-label={label}
        data-testid="balance-chip"
        data-owes={owes ? 'true' : 'false'}
        className={cn(owes && 'border-danger-bg bg-danger-bg text-danger-text hover:bg-danger-bg hover:text-danger-text')}
        onClick={onOpen}
      >
        <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-semibold">{label}</span>
      </Chip>
      {credit && (
        <Chip
          aria-label={creditLabel}
          data-testid="credit-due-chip"
          className="border-info-bg bg-info-bg text-info-text hover:bg-info-bg hover:text-info-text"
          onClick={onOpen}
        >
          <span className="font-semibold">{creditLabel}</span>
        </Chip>
      )}
      {insurer && (
        <>
          <Chip ref={anchor} aria-expanded={open} aria-haspopup="dialog" aria-label={t('billing.insurer_pending_info')} onClick={() => setOpen((v) => !v)}>
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </Chip>
          <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={t('billing.insurer_pending')} placement="bottom">
            <p className="max-w-[280px] text-md text-text">{t('billing.insurer_pending_detail', { amount: money(balance.insurer_pending) })}</p>
          </Popover>
        </>
      )}
    </>
  );
}

export default BalanceChip;
