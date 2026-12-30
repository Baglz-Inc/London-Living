import { Component, type ErrorInfo, type ReactNode } from "react";

type State = { error: Error | null };

export default class MapErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Map failed to render", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const webgl =
      error.name === "GPUInitializationError" || /webgl/i.test(error.message);
    return (
      <div role="alert" style={{ padding: "64px 24px 24px", maxWidth: 640 }}>
        <h2>The map cannot load</h2>
        <p>
          {webgl
            ? "This browser cannot start WebGL2, which the map needs. Try another browser, or enable hardware acceleration in the browser settings and restart the browser. You can still use the controls and browse the ranked results."
            : "An error stopped the map from loading. You can still use the controls and browse the ranked results."}
        </p>
        <p>
          <code>{error.message}</code>
        </p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
