import { Component, type ReactNode } from 'react';
import { log } from './logger';

interface Props {
    children: ReactNode;
}

interface State {
    error: Error | null;
}

/**
 * A crash in the React tree used to leave a blank screen on iOS. Show the
 * error instead, and write it to the on-device log.
 */
export class ErrorBoundary extends Component<Props, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(error: Error, info: { componentStack?: string | null }): void {
        log('BOUNDARY', `${error.message}\n${error.stack ?? ''}\n${info.componentStack ?? ''}`);
    }

    render(): ReactNode {
        if (this.state.error) {
            return (
                <div
                    style={{
                        padding: '24px 18px',
                        minHeight: '100%',
                        background: '#0b0e14',
                        color: '#e6edf3',
                        fontFamily: 'inherit',
                        boxSizing: 'border-box',
                    }}
                >
                    <h1 style={{ fontSize: 18, margin: '0 0 12px' }}>界面出错 / Interface error</h1>
                    <pre
                        style={{
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            background: '#111620',
                            border: '1px solid #283040',
                            borderRadius: 12,
                            padding: 12,
                            fontSize: 12,
                            lineHeight: 1.5,
                            maxHeight: '50vh',
                            overflow: 'auto',
                        }}
                    >
                        {this.state.error.message}
                        {'\n\n'}
                        {this.state.error.stack ?? ''}
                    </pre>
                    <p style={{ fontSize: 13, color: '#8b949e', lineHeight: 1.7 }}>
                        完整日志位于 <code>Documents/NSCB-logs/app.log</code>，点左下角「日志 / Logs」可直接查看。
                    </p>
                    <button
                        onClick={() => window.location.reload()}
                        style={{
                            padding: '10px 16px',
                            borderRadius: 10,
                            border: '1px solid #00d4aa',
                            background: '#00d4aa',
                            color: '#04120f',
                            fontWeight: 600,
                        }}
                    >
                        重新加载 / Reload
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}