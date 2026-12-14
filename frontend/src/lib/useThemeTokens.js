// @ts-check
import { useEffect, useState } from 'react'
import { readTokens } from './shelf3dTheme.js'

/**
 * The 3D shelf's colours, re-read whenever the site's theme flips
 * (`data-theme` on <html>, set by RootLayout), so materials recolour with no
 * scene reload.
 */
export function useThemeTokens() {
  const [tokens, setTokens] = useState(() =>
    readTokens(document.documentElement),
  )
  useEffect(() => {
    const root = document.documentElement
    const reread = () => setTokens(readTokens(root))
    reread()
    const observer = new MutationObserver(reread)
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    return () => observer.disconnect()
  }, [])
  return tokens
}
