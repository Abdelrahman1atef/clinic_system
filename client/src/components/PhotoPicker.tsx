import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera } from 'lucide-react';
import { Avatar, FileTrigger, FormField } from './ui';
import { ImageAvatar } from './ImageAvatar';
import { IMAGE_TYPES, checkPhotoFile } from './photo';

/** The object URL of a chosen file, revoked when the file changes or the view goes. */
const usePreview = (file: File | null) => {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );
  return url;
};

export interface PhotoPickerProps {
  /** The file input's name (`{name}-input` is its test id). */
  name: string;
  label: string;
  /** Whose photo — the initials when there is none. */
  personName: string;
  /** 048 (MVP v1.46 §7 rule 12): a patient's gender — the man / woman figure instead of the initials when there is no photo. */
  gender?: string | null;
  /** The stored photo's address (`photo_url` / `avatar_url`). */
  currentUrl?: string | null;
  /** The file chosen and not saved yet (shown instead of the stored photo). */
  file: File | null;
  /** A valid file was chosen (JPEG or PNG, at most 2 MB). */
  onFile: (file: File) => void;
  /** A refusal from the server. */
  error?: string;
  disabled?: boolean;
}

/**
 * 021 US18 (FR-115, FR-116): choose a person's photo — the stored one (or the initials; 048: a patient's gender figure),
 * the chosen one as a preview, and a refusal of other formats or sizes before anything is sent. The owner saves the file
 * (with its form, or at once).
 */
export function PhotoPicker({ name, label, personName, gender, currentUrl, file, onFile, error, disabled }: PhotoPickerProps) {
  const { t } = useTranslation();
  const preview = usePreview(file);
  const [refusal, setRefusal] = useState<string | null>(null);

  const choose = (files: File[]) => {
    const picked = files[0];
    if (!picked) return;
    const problem = checkPhotoFile(picked);
    if (problem) return setRefusal(t(`previsit.photo.${problem}`));
    setRefusal(null);
    onFile(picked);
  };

  return (
    <FormField label={label} hint={t('previsit.photo.hint')} error={refusal ?? error}>
      <div className="flex items-center gap-ds-4">
        {preview ? (
          <Avatar size="lg" name={personName} src={preview} alt={label} />
        ) : (
          <ImageAvatar size="lg" name={personName} gender={gender} src={currentUrl} alt={label} />
        )}
        <div className="space-y-ds-1">
          <FileTrigger name={name} accept={IMAGE_TYPES.join(',')} disabled={disabled} onFiles={choose}>
            <Camera className="h-4 w-4" aria-hidden="true" />
            {currentUrl || file ? t('previsit.photo.replace') : t('previsit.photo.choose')}
          </FileTrigger>
          {file && <p className="text-sm text-text-secondary">{t('previsit.photo.pending')}</p>}
        </div>
      </div>
    </FormField>
  );
}

export default PhotoPicker;
