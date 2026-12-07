import { useTranslation } from 'react-i18next';
import { Button } from '../../ui';

/** 016: opens the tooth picker beside a tooth-number field. */
export function PickOnChartButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant="secondary" size="sm" className="text-info" onClick={onClick} disabled={disabled} aria-label={t('dental.picker.open')} title={t('dental.picker.open')}>
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7.2 3.2c-2.5 0-4.2 2-4.2 4.8 0 2.1.8 3.5 1.5 5.2.8 2 .9 5.8 2.7 6.8 1.3.7 2-1 2.5-3.2.4-1.7 1-2.8 2.3-2.8s1.9 1.1 2.3 2.8c.5 2.2 1.2 3.9 2.5 3.2 1.8-1 1.9-4.8 2.7-6.8.7-1.7 1.5-3.1 1.5-5.2 0-2.8-1.7-4.8-4.2-4.8-1.8 0-3.1 1.1-4.8 1.1S9 3.2 7.2 3.2Z" />
      </svg>
    </Button>
  );
}

export default PickOnChartButton;
