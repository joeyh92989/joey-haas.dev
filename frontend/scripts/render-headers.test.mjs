import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const yaml = fs.readFileSync(path.join(here, '..', '..', 'render.yaml'), 'utf8')
const site = yaml.split('# Python API')[0]

function header(name, route = '/*') {
  const pattern = new RegExp(
    `- path: ${route.replaceAll('*', '\\*')}\\n\\s+name: ${name}\\n\\s+value: (.+)`,
  )
  return site.match(pattern)?.[1]
}

describe('render.yaml static site headers', () => {
  it('caches hashed assets for a year, immutable, and nothing else', () => {
    expect(header('Cache-Control', '/assets/*')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(header('Cache-Control')).toBeUndefined()
  })

  it('sends HSTS, a referrer policy and a permissions policy', () => {
    expect(header('Strict-Transport-Security')).toBe('max-age=31536000')
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    // The ISBN scanner needs getUserMedia on this origin (#639); the rest
    // stay off.
    expect(header('Permissions-Policy')).toBe(
      'camera=(self), microphone=(), geolocation=()',
    )
  })

  it('sends noindex for every /admin URL and leaves public pages indexable', () => {
    // No-slash admin paths hit the catch-all and get the shell without the
    // robots meta, so the header is what covers them (#1163).
    expect(header('X-Robots-Tag', '/admin')).toBe('noindex')
    expect(header('X-Robots-Tag', '/admin/*')).toBe('noindex')
    expect(header('X-Robots-Tag')).toBeUndefined()
    const tagged = [...site.matchAll(/path: (\S+)\n\s+name: X-Robots-Tag/g)]
    expect(tagged.map(([, route]) => route)).toEqual(['/admin', '/admin/*'])
  })

  it('lets the report-only CSP load images from the API and TMDB', () => {
    const csp = header('Content-Security-Policy-Report-Only')
    const imgSrc = csp.match(/img-src ([^;]+);/)[1].split(' ')
    // Intake photos and closet garments come from the API origin (#640).
    expect(imgSrc).toContain('https://api.joey-haas.dev')
    expect(imgSrc).toContain('https://image.tmdb.org')
  })

  it('hashes the pre-paint theme script in the report-only CSP', () => {
    const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8')
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    expect(inline).toHaveLength(1)
    const hash = crypto
      .createHash('sha256')
      .update(inline[0][1])
      .digest('base64')
    expect(header('Content-Security-Policy-Report-Only')).toContain(
      `'sha256-${hash}'`,
    )
  })
})
