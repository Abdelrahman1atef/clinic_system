import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Chip, FileTrigger } from '../../components/ui';

/** 014 research R1 / R14. */
describe('<Chip>', () => {
  it('is a toggle with aria-pressed when given `pressed`', async () => {
    const onClick = vi.fn();
    render(<Chip pressed onClick={onClick}>Today</Chip>);
    const chip = screen.getByRole('button', { name: 'Today' });
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is a plain action without `pressed`', () => {
    render(<Chip>+1 week</Chip>);
    expect(screen.getByRole('button', { name: '+1 week' })).not.toHaveAttribute('aria-pressed');
  });
});

describe('<FileTrigger>', () => {
  it('opens the file picker from its button and hands the chosen files on', async () => {
    const onFiles = vi.fn();
    render(<FileTrigger name="up" onFiles={onFiles} multiple>Upload</FileTrigger>);
    const input = screen.getByTestId('up-input') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(click).toHaveBeenCalled();
    const file = new File(['x'], 'x.jpg', { type: 'image/jpeg' });
    await userEvent.upload(input, file);
    expect(onFiles).toHaveBeenCalledWith([file]);
  });
});
