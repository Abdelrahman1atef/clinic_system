import { useTranslation } from 'react-i18next';
import { Button } from '../../ui';

/** 016: opens the tooth picker beside a tooth-number field. */
export function PickOnChartButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant="secondary" size="sm" onClick={onClick} disabled={disabled}>
      {t('dental.picker.open')}
    </Button>
  );
}

export default PickOnChartButton;
