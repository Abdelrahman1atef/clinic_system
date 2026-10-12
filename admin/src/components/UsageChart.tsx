import { useTranslation } from 'react-i18next';
import { BarChart } from '@clinic/ui';
import type { UsageRow } from '../api/tenants';

/** Messages per day by channel, drawn with the kit's bar chart (the table beside it carries the exact figures). */
export default function UsageChart({ rows }: { rows: UsageRow[] }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  return (
    <BarChart
      ariaLabel={t('usage.chart_label')}
      emptyLabel={t('usage.empty')}
      format={(value) => format.format(value)}
      series={[
        { name: t('usage.whatsapp'), token: 'chart-1' },
        { name: t('usage.sms'), token: 'chart-2' },
        { name: t('usage.email'), token: 'chart-3' },
      ]}
      data={rows.map((row) => ({ key: row.date, label: row.date.slice(5), values: [row.messages_whatsapp, row.messages_sms, row.messages_email] }))}
    />
  );
}
