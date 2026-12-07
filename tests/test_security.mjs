import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import { isPathInside } from '../lib/index.js'

const root = path.resolve('library-root')

test('accepts a real child path', () => {
  assert.equal(isPathInside(root, path.join(root, 'book-1', 'source.pdf')), true)
})

test('rejects traversal and sibling prefixes', () => {
  assert.equal(isPathInside(root, path.join(root, '..', 'outside')), false)
  assert.equal(isPathInside(root, `${root}-evil`), false)
  assert.equal(isPathInside(root, path.resolve('/')), false)
})

test('root itself is opt-in only', () => {
  assert.equal(isPathInside(root, root), false)
  assert.equal(isPathInside(root, root, true), true)
})