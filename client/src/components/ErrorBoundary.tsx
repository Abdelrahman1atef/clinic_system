import { Component, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouteError } from 'react-router-dom';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { formatReference, newReference } from '../utils/reference';
import { reportClientError } from '../api/client-errors';

const messageOf = (error: unknown): string | null =>
  error instanceof Error ? error.message || null : typeof error === 'string' ? error : null;

/**
 * The recovery screen (013 B001-1, B001-3). The translated message is always the one shown; the raw
 * runtime text — English browser wording, not for staff — sits in a collapsed "Technical details" block.
 * Shared by the root ErrorBoundary and the router's errorElement (research R2). 026 (D7, FR-018/FR-020): a
 * reference the caller can read back to support, matching the `client-error` log line the crash was reported as.
 */
export const CrashScreen = ({ error, reference }: { error?: unknown; reference?: string }) => {
  const { t } = useTranslation();
  const detail = messageOf(error);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg p-ds-5">
      <Card className="w-full max-w-md space-y-ds-4 p-ds-6 text-center shadow-md">
        <h2 className="text-h2 font-bold text-danger">{t('errors.something_went_wrong')}</h2>
        <Alert variant="error">
          {reference ? t('errors.unexpected_with_reference', { reference: formatReference(reference) }) : t('errors.unexpected')}
        </Alert>
        {detail && (
          <details className="text-start text-sm text-text-secondary">
            <summary className="cursor-pointer">{t('errors.technical_details')}</summary>
            <pre dir="ltr" className="mt-ds-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-sm bg-bg p-ds-3">
              {detail}
            </pre>
          </details>
        )}
        <Button onClick={() => window.location.reload()}>{t('common.refresh_page')}</Button>
      </Card>
    </div>
  );
};

/** Router errorElement: a render error inside a route lands here instead of React Router's English default. A
 * fresh instance mounts per crash, so the lazily-initialised reference and the one-time effect below both fire
 * exactly once per crash — never during render. */
export const RouteCrashScreen = () => {
  const error = useRouteError();
  const [reference] = useState(() => newReference());

  useEffect(() => {
    console.error('Route error:', error);
    reportClientError({
      message: messageOf(error) ?? 'Route error',
      stack: error instanceof Error ? error.stack : undefined,
      route: typeof window === 'undefined' ? '' : window.location.pathname,
      reference,
    });
    // Reported once, for this crash instance only — `error`/`reference` never change for the component's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <CrashScreen error={error} reference={reference} />;
};

interface BoundaryState {
  hasError: boolean;
  error: Error | null;
  reference: string | null;
}

/** Class boundary (hooks cannot catch render errors); the screen itself is the localised CrashScreen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  public state: BoundaryState = { hasError: false, error: null, reference: null };

  public static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { hasError: true, error };
  }

  /** Runs once per crash (React calls it once per catch, never on a later re-render of the same instance) — the
   * reference generated here is the one shown and the one reported, so they always match. */
  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    const reference = newReference();
    this.setState({ reference });
    reportClientError({
      message: error.message || 'Uncaught error',
      stack: error.stack,
      route: typeof window === 'undefined' ? '' : window.location.pathname,
      reference,
    });
  }

  public render() {
    if (this.state.hasError) return <CrashScreen error={this.state.error} reference={this.state.reference ?? undefined} />;
    return this.props.children;
  }
}
