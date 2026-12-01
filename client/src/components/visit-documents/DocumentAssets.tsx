import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../api/client';
import * as users from '../../api/users';
import { Alert, Button, Checkbox, FileTrigger } from '../ui';

const kinds = ['signature', 'stamp'] as const;

export function DocumentAssets({ onSelect, selection }: {
  onSelect?: (selection: users.DocumentAssetSelection) => void;
  selection?: users.DocumentAssetSelection;
}) {
  const { t } = useTranslation();
  const [assets, setAssets] = useState<users.DocumentAssetAvailability | null>(null);
  const [loading, setLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (operation: () => Promise<users.DocumentAssetAvailability>) => {
    setLoading(true);
    setError(null);
    try {
      setAssets(await operation());
      setDirty(true);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-ds-2">
      {error && <Alert variant="error">{error}</Alert>}
      {!assets ? (
        <Button variant="secondary" size="sm" isLoading={loading} onClick={() => void act(users.getMyDocumentAssets)}>
          {t(onSelect ? 'provider_assets.choose' : 'provider_assets.manage')}
        </Button>
      ) : onSelect ? (
        kinds.some((kind) => assets[kind]) ? (
          <fieldset className="flex flex-wrap gap-ds-3">
            <legend className="text-sm">{t('provider_assets.choose')}</legend>
            {kinds.filter((kind) => assets[kind]).map((kind) => (
              <Checkbox key={kind} label={t(`provider_assets.${kind}`)}
                checked={selection?.[`use_${kind}`] === true}
                onChange={(event) => onSelect({ ...selection, [`use_${kind}`]: event.target.checked })} />
            ))}
          </fieldset>
        ) : <p className="text-sm text-text-secondary">{t('provider_assets.none')}</p>
      ) : (
        <>
          <p className="text-sm text-text-secondary">{t('provider_assets.hint')}</p>
          {kinds.map((kind) => (
            <div key={kind} className="flex flex-wrap items-center gap-ds-2">
              <span className="text-sm">{t(`provider_assets.${kind}`)}</span>
              <FileTrigger name={`provider_${kind}`} accept="image/png,image/jpeg" disabled={loading}
                onFiles={(files) => { const file = files[0]; if (file) void act(() => users.uploadMyDocumentAsset(kind, file)); }}>
                {t(assets[kind] ? 'provider_assets.replace' : 'provider_assets.upload')}
              </FileTrigger>
              {assets[kind] && (
                <Button variant="ghost" size="sm" disabled={loading} onClick={() => void act(() => users.removeMyDocumentAsset(kind))}>
                  {t('provider_assets.remove')}
                </Button>
              )}
            </div>
          ))}
          {dirty && <Button size="sm" disabled={loading} isLoading={loading} onClick={() => setDirty(false)}>{t('provider_assets.save')}</Button>}
        </>
      )}
    </div>
  );
}
