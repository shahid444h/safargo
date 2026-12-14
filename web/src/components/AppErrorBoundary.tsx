import React from 'react';

interface State {
  hasError: boolean;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Prevent blank screen or leaked stack traces in production UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            background: '#f4f6f9',
          }}
        >
          <div className="card" style={{ maxWidth: 440, padding: 32, textAlign: 'center' }}>
            <h2 style={{ marginTop: 0 }}>Something went wrong</h2>
            <p className="muted" style={{ lineHeight: 1.6 }}>
              We encountered an unexpected display issue. Please reload or try again to continue safely.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18 }}>
              <button
                type="button"
                className="btn-primary"
                onClick={() => this.setState({ hasError: false })}
              >
                Try Again
              </button>
              <button
                type="button"
                className="btn-outline"
                onClick={() => window.location.reload()}
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
