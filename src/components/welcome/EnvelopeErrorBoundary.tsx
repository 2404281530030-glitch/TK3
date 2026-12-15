import { Component, type ErrorInfo, type ReactNode } from "react";

interface EnvelopeErrorBoundaryProps {
  children: ReactNode;
  onFallback: () => void;
}

interface EnvelopeErrorBoundaryState {
  hasError: boolean;
}

/**
 * Isolates lazy loading or runtime rendering errors inside the welcome envelope
 * overlay so users always continue smoothly to their destination.
 */
export class EnvelopeErrorBoundary extends Component<
  EnvelopeErrorBoundaryProps,
  EnvelopeErrorBoundaryState
> {
  override state: EnvelopeErrorBoundaryState = { hasError: false };
  private notified = false;

  static getDerivedStateFromError(): EnvelopeErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    console.error("[WelcomeEnvelope] Fallback triggered:", error);
    if (!this.notified) {
      this.notified = true;
      queueMicrotask(() => this.props.onFallback());
    }
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}
