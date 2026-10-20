import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../../utils/time';
import { dateLocale } from '../../utils/date';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * 024: an instant as the campaign screens show it — the device's date in the current language and the time in the
 * user's 12/24-hour preference (as the message history writes its dates); `—` for none.
 */
export const useDateTime = () => {
  const { i18n } = useTranslation();
  const fmt = useFormatTime();
  const locale = dateLocale(i18n.language);
  return useCallback(
    (iso: string | null | undefined) => {
      if (!iso) return '—';
      const d = new Date(iso);
      return `${d.toLocaleDateString(locale)} ${fmt(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
    },
    [locale, fmt]
  );
};
