import React, { useRef, type ReactNode } from 'react';
import { Button } from './Button';

export interface FileTriggerProps {
  name: string;
  children: ReactNode;
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'md' | 'sm';
  className?: string;
  'aria-label'?: string;
}

/**
 * 014 research R14: a button that opens the system file picker directly (no intermediate dialog step) and hands
 * the chosen files on. With FilePicker, the only file inputs in the app — both inside the kit (constitution IV).
 */
export const FileTrigger = ({ name, children, onFiles, accept, multiple, disabled, variant = 'secondary', size = 'sm', className, 'aria-label': ariaLabel }: FileTriggerProps) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    // Reset so picking the same file again still fires a change event.
    e.target.value = '';
    if (files.length > 0) onFiles(files);
  };

  return (
    <>
      <Button variant={variant} size={size} className={className} disabled={disabled} aria-label={ariaLabel} onClick={() => inputRef.current?.click()}>
        {children}
      </Button>
      <input
        ref={inputRef}
        name={name}
        data-testid={`${name}-input`}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={handleChange}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
    </>
  );
};

FileTrigger.displayName = 'FileTrigger';
