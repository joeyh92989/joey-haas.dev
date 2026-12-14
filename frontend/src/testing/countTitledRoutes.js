import { parse } from 'espree'

/**
 * Counts the <Route> elements in a JSX source that set a document title: a
 * leaf route (no children) with a `path` or `index` prop whose element is not
 * a redirect. It reads the syntax tree, so a <Route> split over several lines,
 * reformatted by Prettier or followed by a comment counts the same as a
 * one-liner (the old guard counted lines of text).
 *
 * Not counted: layout routes (they have children), a route with neither `path`
 * nor `index`, and one whose element is `Navigate` or any `*Redirect`
 * component, which set no title of their own.
 */
export function countTitledRoutes(source) {
  const ast = parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  })
  let count = 0
  walk(ast, (node) => {
    if (node.type !== 'JSXElement' || nameOf(node.openingElement) !== 'Route') {
      return
    }
    const props = node.openingElement.attributes
    const named = (name) =>
      props.find((p) => p.type === 'JSXAttribute' && p.name.name === name)
    const hasChildren = node.children.some(
      (child) => child.type !== 'JSXText' || child.value.trim() !== '',
    )
    if (hasChildren || !(named('path') || named('index'))) return
    const element = named('element')?.value?.expression
    if (
      element?.type === 'JSXElement' &&
      /^(Navigate|\w*Redirect)$/.test(nameOf(element.openingElement))
    ) {
      return
    }
    count += 1
  })
  return count
}

function nameOf(opening) {
  return opening.name.type === 'JSXIdentifier' ? opening.name.name : ''
}

/** Visits every node of an ESTree/JSX tree, parents before children. */
function walk(node, visit) {
  if (Array.isArray(node)) {
    node.forEach((child) => walk(child, visit))
    return
  }
  if (!node || typeof node.type !== 'string') return
  visit(node)
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'loc' && value && typeof value === 'object') walk(value, visit)
  }
}
