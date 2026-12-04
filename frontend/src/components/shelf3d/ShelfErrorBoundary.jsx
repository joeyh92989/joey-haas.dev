import { Component } from 'react'

/**
 * Catches a render error under the 3D scene (a lost or refused WebGL context
 * throws from the canvas) and shows `fallback` instead of a blank page.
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
