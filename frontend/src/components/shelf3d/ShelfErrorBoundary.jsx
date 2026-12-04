import { Component } from 'react'

/**
 * Catches a render error under the 3D scene and shows `fallback` instead of a
 * blank page. A lost context (`webglcontextlost`) is not a render error: it
 * blanks the canvas without throwing, and #715 will handle it.
 */
export default class ShelfErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error) {
    console.error('3D shelf failed to render', error)
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
