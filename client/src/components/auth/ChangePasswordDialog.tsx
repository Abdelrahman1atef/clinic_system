import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as authApi from '../../api/auth';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal, useToast } from '../ui';

export interface ChangePasswordDialogProps {
  open: boolean;
  onClose: () => void;
}

/** 026 (FR-005a): the user menu's *Change password* — current + new + confirm, rule-7 hint, keeps this session. */
export default function ChangePasswordDialog({ open, onClose }: ChangePasswordDialogProps) {
  const { t } = useTranslation();
  const { login } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const close = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setMismatch(undefined);
    reset();
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    if (next !== confirm) {
      setMismatch(t('auth.passwords_mismatch'));
      return;
    }
    setMismatch(undefined);
    setLoading(true);
    try {
      const result = await authApi.changePassword(current, next);
      login(result);
      toast.show({ variant: 'success', message: t('auth.password_changed') });
      close();
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={close} size="sm" title={t('auth.change_password')}>
      <form className="space-y-ds-5" onSubmit={handleSubmit} noValidate>
        <p className="text-md text-text-secondary">{t('auth.change_password_hint')}</p>
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input
          type="password" revealable
          name="current_password"
          autoComplete="current-password"
          required
          dir="ltr"
          label={t('auth.current_password')}
          value={current}
          error={fieldErrors.current_password}
          onChange={(e) => {
            setCurrent(e.target.value);
            clearField('current_password');
          }}
        />
        <Input
          type="password" revealable
          name="new_password"
          autoComplete="new-password"
          required
          dir="ltr"
          label={t('auth.new_password')}
          value={next}
          error={fieldErrors.new_password}
          onChange={(e) => {
            setNext(e.target.value);
            clearField('new_password');
            setMismatch(undefined);
          }}
        />
        <Input
          type="password" revealable
          name="confirm_password"
          autoComplete="new-password"
          required
          dir="ltr"
          label={t('auth.confirm_password')}
          value={confirm}
          error={mismatch}
          onChange={(e) => {
            setConfirm(e.target.value);
            setMismatch(undefined);
          }}
        />
        <div className="flex justify-end gap-ds-2">
          <Button type="button" variant="secondary" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" isLoading={loading}>
            {t('auth.change_password')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
