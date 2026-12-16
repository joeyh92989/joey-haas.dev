import { beforeEach } from 'vitest'
import { configure } from '@testing-library/react'
import { notifyManager } from '@tanstack/react-query'
import * as snapshot from './lib/snapshot.js'

// findBy* and waitFor stop at 1 s by default, tuned for an idle machine.
// They return as soon as their condition holds, so a higher ceiling costs
// nothing when the machine is quiet and stops a loaded one failing (#244).
configure({ asyncUtilTimeout: 10000 })

// react-query batches its notifications on setTimeout(0), which a fake clock
// never runs; a microtask keeps fake-timer suites working (#1076).
notifyManager.setScheduler(queueMicrotask)

// readSnapshot caches per page load; each test starts a new one.
beforeEach(() => {
  snapshot.resetSnapshotCache?.()
})
