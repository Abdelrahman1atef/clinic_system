import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';

interface BoundaryProps {
  children: ReactNode;
  title: string;
  fallbackMessage: string;
  actionLabel: string;
}

interface BoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundaryInner extends Component<BoundaryProps, BoundaryState> {
  public state: BoundaryState = { hasError: false, error: null };

  public static getDerivedStateFromError(error: Error): BoundaryState {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
          <div className="max-w-md w-full bg-white rounded-lg shadow p-6 text-center space-y-4">
            <h2 className="text-2xl font-bold text-red-600">{this.props.title}</h2>
            <Alert variant="error">{this.state.error?.message || this.props.fallbackMessage}</Alert>
            <Button onClick={() => window.location.reload()}>{this.props.actionLabel}</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Localised wrapper: class components cannot use hooks, so texts are resolved here. */
export const ErrorBoundary = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  return (
    <ErrorBoundaryInner
      title={t('errors.something_went_wrong')}
      fallbackMessage={t('errors.unexpected')}
      actionLabel={t('common.refresh_page')}
    >
      {children}
    </ErrorBoundaryInner>
  );
};
