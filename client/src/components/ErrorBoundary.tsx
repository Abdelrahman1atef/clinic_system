import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouteError } from 'react-router-dom';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Card } from './ui/Card';

const messageOf = (error: unknown): string | null =>
  error instanceof Error ? error.message || null : typeof error === 'string' ? error : null;

/**
 * The recovery screen (013 B001-1, B001-3). The translated message is always the one shown; the raw
 * runtime text — English browser wording, not for staff — sits in a collapsed "Technical details" block.
 * Shared by the root ErrorBoundary and the router's errorElement (research R2).
 */
export const CrashScreen = ({ error }: { error?: unknown }) => {
  const { t } = useTranslation();
  const detail = messageOf(error);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg p-ds-5">
      <Card className="w-full max-w-md space-y-ds-4 p-ds-6 text-center shadow-md">
        <h2 className="text-h2 font-bold text-danger">{t('errors.something_went_wrong')}</h2>
        <Alert variant="error">{t('errors.unexpected')}</Alert>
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

/** Router errorElement: a render error inside a route lands here instead of React Router's English default. */
export const RouteCrashScreen = () => {
  const error = useRouteError();
  console.error('Route error:', error);
  return <CrashScreen error={error} />;
};

interface BoundaryState {
  hasError: boolean;
  error: Error | null;
}

/** Class boundary (hooks cannot catch render errors); the screen itself is the localised CrashScreen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  public state: BoundaryState = { hasError: false, error: null };

  public static getDerivedStateFromError(error: Error): BoundaryState {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) return <CrashScreen error={this.state.error} />;
    return this.props.children;
  }
}
