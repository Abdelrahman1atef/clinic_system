import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from './cn';
import { FormField, describedBy } from './FormField';
import { Button } from './Button';

export interface FilePickerProps {
  name: string;
  label?: string;
  hint?: string;
  error?: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}

/**
 * Contract: components/ui/FilePicker.tsx (constitution IV) — the only place `<input type="file">`
 * appears. A visually hidden input opened by a Button, plus a keyboard-reachable drop zone.
 */
export const FilePicker = ({ name, label, hint, error, accept, multiple, disabled, onFiles }: FilePickerProps) => {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = name;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) onFiles(files);
    // Reset so choosing the same file again still fires a change event.
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) onFiles(files);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  return (
    <FormField htmlFor={inputId} label={label} hint={hint} error={error}>
      <div
        className={cn(
          'flex flex-col items-center gap-ds-2 rounded-md border border-dashed border-control-border p-ds-5 text-center',
          disabled && 'opacity-60'
        )}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <input
          ref={inputRef}
          id={inputId}
          name={name}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          onChange={handleChange}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(inputId, hint, error)}
          className="sr-only"
        />
        <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
          {t('ui.file_picker.choose')}
        </Button>
        <span className="text-sm text-text-secondary">{t('ui.file_picker.drop_here')}</span>
      </div>
    </FormField>
  );
};

FilePicker.displayName = 'FilePicker';
