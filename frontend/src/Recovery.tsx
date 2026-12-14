import { Component, useState, useEffect, type ReactNode } from "react";
import { CircleAlert, RefreshCw, WifiOff, Unplug } from "lucide-react";

export function LoadFailure({
  subject,
  error,
  retry,
  busy,
}: {
  subject: string;
  error: Error;
  retry: () => void;
  busy: boolean;
}) {
  return (
    <section className="loadFailure">
      <CircleAlert aria-hidden="true" />
      <div role="alert">
        <strong>Couldn’t load {subject}</strong>
        <p>{error.message}</p>
      </div>
      <button disabled={busy} aria-busy={busy} onClick={() => retry()}>
        <RefreshCw aria-hidden="true" /> Retry
      </button>
    </section>
  );
}

export function ConnectionStatus() {
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    sync();
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  return offline ? (
    <div role="status" className="offlineNotice">
      <WifiOff aria-hidden="true" /> You’re offline. Reconnect to load or save
      changes.
    </div>
  ) : null;
}

export class RecoveryBoundary extends Component<{
  children: ReactNode;
  diagram?: boolean;
}> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.diagram)
      return (
        <LoadFailure
          subject="the diagram"
          error={Error("The rest of this workspace is still available.")}
          busy={false}
          retry={() => this.setState({ failed: false })}
        />
      );
    return (
      <main className="app dark recoveryPage">
        <section role="alert">
          <Unplug aria-hidden="true" />
          <h1>DeleteLens couldn’t display this page</h1>
          <p>Reload to start again. Unsaved edits may be lost.</p>
          <button className="primary" onClick={() => location.reload()}>
            <RefreshCw aria-hidden="true" /> Reload page
          </button>
        </section>
      </main>
    );
  }
}
