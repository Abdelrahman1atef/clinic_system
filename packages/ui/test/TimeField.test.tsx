import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentProps } from 'react';
import { TimeField } from '../src/TimeField';
import { UiPreferencesProvider, type TimeFormat } from '../src/UiPreferencesProvider';
import { chooseTime, timeParts, timeValue } from './timeField';
import { switchLanguage } from './setup';

const Harness = ({ initial = '', onValue, timeFormat, ...rest }: { initial?: string; onValue?: (v: string) => void; timeFormat?: TimeFormat } & Partial<ComponentProps<typeof TimeField>>) => {
  const [v, setV] = useState(initial);
  const field = (
    <TimeField
      label="Opens"
      name="t"
      value={v}
      onChange={(x) => {
        setV(x);
        onValue?.(x);
      }}
      {...rest}
    />
  );
  return timeFormat ? <UiPreferencesProvider timeFormat={timeFormat}>{field}</UiPreferencesProvider> : field;
};

const filled = (select: HTMLSelectElement) => within(select).getAllByRole('option').map((o) => (o as HTMLOptionElement).value).filter(Boolean);

describe('<TimeField>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });
  afterEach(() => {
    cleanup();
  });

  it('renders hour, minute and AM/PM selects in the 12-hour default', () => {
    render(<Harness initial="13:05" />);
    const group = screen.getByRole('group', { name: 'Opens' });
    const [hour, minute, period] = timeParts(group);
    expect([hour.value, minute.value, period.value]).toEqual(['1', '05', 'pm']);
    expect(filled(hour)).toHaveLength(12);
    expect(within(period).getByRole('option', { name: 'PM' })).toBeInTheDocument();
    expect(hour).toHaveAccessibleName('Hour');
    expect(minute).toHaveAccessibleName('Minute');
    expect(period).toHaveAccessibleName('AM/PM');
  });

  it('maps midnight and noon to 12 AM and 12 PM', () => {
    const a = render(<Harness initial="00:00" />);
    expect(timeParts(screen.getByRole('group')).map((s) => s.value)).toEqual(['12', '00', 'am']);
    a.unmount();
    render(<Harness initial="12:00" />);
    expect(timeParts(screen.getByRole('group')).map((s) => s.value)).toEqual(['12', '00', 'pm']);
  });

  it('shows two selects (00-23) in the 24-hour preference', () => {
    render(<Harness timeFormat="24h" initial="13:05" />);
    const parts = timeParts(screen.getByRole('group'));
    expect(parts).toHaveLength(2);
    expect(parts.map((s) => s.value)).toEqual(['13', '05']);
    expect(filled(parts[0])).toHaveLength(24);
  });

  it('emits HH:mm (24-hour) once every part is chosen and nothing until then', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const group = screen.getByRole('group');
    const [hour, minute, period] = timeParts(group);
    await userEvent.selectOptions(hour, '3');
    await userEvent.selectOptions(minute, '30');
    expect(timeValue(group)).toBe('');
    expect(onValue).not.toHaveBeenCalled(); // still '' -> nothing to report
    await userEvent.selectOptions(period, 'pm');
    expect(onValue).toHaveBeenLastCalledWith('15:30');
    expect(timeValue(group)).toBe('15:30');
    await userEvent.selectOptions(period, 'am');
    expect(onValue).toHaveBeenLastCalledWith('03:30');
  });

  it('emits 24-hour values from the two-select layout', async () => {
const onValue = vi.fn();
    render(<Harness timeFormat="24h" onValue={onValue} />);
    await chooseTime(screen.getByRole('group'), '09:45', '24h');
    expect(onValue).toHaveBeenLastCalledWith('09:45');
  });

  it('keeps 12 AM / 12 PM correct when chosen', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const group = screen.getByRole('group');
    await chooseTime(group, '00:00');
    expect(onValue).toHaveBeenLastCalledWith('00:00');
    await chooseTime(group, '12:00');
    expect(onValue).toHaveBeenLastCalledWith('12:00');
  });

  it('adds an off-step minute of the current value as an extra option', () => {
    render(<Harness initial="09:13" />);
    const minute = timeParts(screen.getByRole('group'))[1];
    const values = filled(minute);
    expect(values).toHaveLength(13);
    expect(values).toContain('13');
    expect(minute.value).toBe('13');
  });

  it('honours the step prop', () => {
    render(<Harness step={15} />);
    expect(filled(timeParts(screen.getByRole('group'))[1])).toEqual(['00', '15', '30', '45']);
  });

  it('clears the partial selection when the caller resets the value', async () => {
    const Reset = () => {
      const [v, setV] = useState('10:00');
      return (
        <>
          <TimeField label="Opens" value={v} onChange={setV} />
          <button onClick={() => setV('')}>reset</button>
        </>
      );
    };
    render(<Reset />);
    await userEvent.click(screen.getByRole('button', { name: 'reset' }));
    expect(timeParts(screen.getByRole('group')).map((s) => s.value)).toEqual(['', '', '']);
  });

  it('disables every select', () => {
    render(<Harness initial="09:00" disabled />);
    timeParts(screen.getByRole('group')).forEach((s) => expect(s).toBeDisabled());
  });

  it('marks the group and selects invalid and links the error and hint', () => {
    render(<Harness initial="09:00" error="Closing must be later" hint="Local time" required />);
    const group = screen.getByRole('group', { name: /Opens/ });
    expect(group).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Closing must be later');
    timeParts(group).forEach((s) => {
      expect(s).toHaveAttribute('aria-invalid', 'true');
      expect(s).toBeRequired();
      expect(s.getAttribute('aria-describedby')).toContain('t-error');
      expect(s.getAttribute('aria-describedby')).toContain('t-hint');
    });
  });

  it('is labelled in Arabic with LTR digit order', async () => {
    await switchLanguage('ar');
    render(<Harness initial="15:30" />);
    const group = screen.getByRole('group', { name: 'Opens' });
    expect(group).toHaveAttribute('dir', 'ltr');
    const [hour, minute, period] = timeParts(group);
    expect(hour).toHaveAccessibleName('الساعة');
    expect(minute).toHaveAccessibleName('الدقيقة');
    expect(period).toHaveAccessibleName('ص/م');
    expect(within(period).getByRole('option', { name: 'م' })).toBeInTheDocument();
    await switchLanguage('en');
  });
});
