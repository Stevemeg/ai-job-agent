import { Component, type ReactNode } from 'react'
import { CrashState } from './states'

/** The last resort, around the whole app. Inside a page the router's
 * errorElement catches it first and keeps the navigation (src/routes.tsx).
 * React itself logs the error to the console. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <main className="mx-auto max-w-page p-4">
        <CrashState />
      </main>
    )
  }
}
