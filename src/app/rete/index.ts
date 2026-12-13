/* eslint-disable */
import { createEditor as create } from './editor'
// #98: devEditor (3.5k lines of dev-only sample graph + hand-copied specs)
// is dynamically imported so it never ships in the prod bundle; the
// type-only import keeps the public signature identical.
import type { createEditor as createDev } from './devEditor'

export const createEditor = ((...args: Parameters<typeof create>) => {
  return create.apply(this, args)
}) as typeof create

export const createEditorDev = ((...args: Parameters<typeof createDev>) => {
  return import('./devEditor').then((m) => m.createEditor.apply(this, args))
}) as typeof createDev