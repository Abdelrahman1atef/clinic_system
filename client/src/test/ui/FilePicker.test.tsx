import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FilePicker } from '../../components/ui/FilePicker';

const file = (name = 'a.jpg', type = 'image/jpeg') => new File(['x'], name, { type });

describe('<FilePicker>', () => {
  it('clicking the button opens the hidden file input', () => {
    render(<FilePicker name="files" onFiles={() => undefined} />);
    const button = screen.getByRole('button');
    const input = document.getElementById('files') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, 'click');
    fireEvent.click(button);
    expect(clickSpy).toHaveBeenCalled();
  });

  it('forwards chosen files to onFiles', () => {
    const onFiles = vi.fn();
    render(<FilePicker name="files" onFiles={onFiles} multiple />);
    const input = document.getElementById('files') as HTMLInputElement;
    const f = file();
    fireEvent.change(input, { target: { files: [f] } });
    expect(onFiles).toHaveBeenCalledWith([f]);
  });

  it('delivers dropped files', () => {
    const onFiles = vi.fn();
    render(<FilePicker name="files" onFiles={onFiles} />);
    const dropZone = screen.getByText(/drop/i).closest('div')!;
    const f = file('b.png', 'image/png');
    fireEvent.drop(dropZone, { dataTransfer: { files: [f] } });
    expect(onFiles).toHaveBeenCalledWith([f]);
  });

  it('renders the error with aria-invalid', () => {
    render(<FilePicker name="files" onFiles={() => undefined} error="Too large" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Too large');
    const input = document.getElementById('files') as HTMLInputElement;
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('disables the button and input when disabled', () => {
    render(<FilePicker name="files" onFiles={() => undefined} disabled />);
    expect(screen.getByRole('button')).toBeDisabled();
    const input = document.getElementById('files') as HTMLInputElement;
    expect(input).toBeDisabled();
  });
});
