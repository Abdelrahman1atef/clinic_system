import { within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** The hour / minute (/ period) selects of a TimeField group (`getByLabelText(/Opens/)` returns the group). */
export const timeParts = (group: HTMLElement) => within(group).getAllByRole('combobox') as HTMLSelectElement[];

/** Chooses `HH:mm` (24-hour) in a TimeField, whichever layout (12-hour or 24-hour) the user's preference shows. */
export const chooseTime = async (group: HTMLElement, hhmm: string, format?: '12h' | '24h') => {
  const [h, m] = hhmm.split(':').map(Number);
  const [hour, minute, period] = timeParts(group);
  if ((format ?? (period ? '12h' : '24h')) === '24h') {
    await userEvent.selectOptions(hour, String(h).padStart(2, '0'));
  } else {
    await userEvent.selectOptions(hour, String(h % 12 === 0 ? 12 : h % 12));
    await userEvent.selectOptions(period, h < 12 ? 'am' : 'pm');
  }
  await userEvent.selectOptions(minute, String(m).padStart(2, '0'));
};

/** The `HH:mm` a TimeField currently shows ('' while incomplete). */
export const timeValue = (group: HTMLElement): string => {
  const [hour, minute, period] = timeParts(group);
  if (!hour.value || !minute.value || (period && !period.value)) return '';
  const h = Number(hour.value);
  const h24 = period ? (h % 12) + (period.value === 'pm' ? 12 : 0) : h;
  return `${String(h24).padStart(2, '0')}:${minute.value}`;
};
