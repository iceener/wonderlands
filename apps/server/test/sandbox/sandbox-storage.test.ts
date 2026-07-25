import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  pruneSandboxInstallArtifacts,
  sweepStaleSandboxRuns,
} from '../../src/application/sandbox/sandbox-storage'

const DAY_MS = 24 * 60 * 60 * 1000

const tempRoots: string[] = []

const createWorkspacesRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'wl-sandbox-storage-'))
  tempRoots.push(root)
  return root
}

const createRun = async (input: {
  ageMs: number
  nowMs: number
  runId: string
  workspacesRootRef: string
}): Promise<string> => {
  const runRef = join(input.workspacesRootRef, 'ten_a', 'acc_a', 'runs', input.runId)
  const sandboxRef = join(runRef, 'sandboxes', `sbx_${input.runId}`)

  await mkdir(join(sandboxRef, 'work'), { recursive: true })
  await writeFile(join(sandboxRef, 'work', 'task.mjs'), 'console.log(1)', 'utf8')

  const touchedAt = new Date(input.nowMs - input.ageMs)

  for (const path of [sandboxRef, runRef]) {
    await utimes(path, touchedAt, touchedAt)
  }

  return runRef
}

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

afterEach(async () => {
  for (const root of tempRoots.splice(0)) {
    await rm(root, {
      force: true,
      recursive: true,
    })
  }
})

describe('pruneSandboxInstallArtifacts', () => {
  test('removes package install output but keeps script files', async () => {
    const workRootRef = join(await createWorkspacesRoot(), 'work')

    await mkdir(join(workRootRef, 'node_modules', 'left-pad'), { recursive: true })
    await mkdir(join(workRootRef, '.npm-cache', '_cacache'), { recursive: true })
    await writeFile(join(workRootRef, 'task.mjs'), 'console.log(1)', 'utf8')

    await pruneSandboxInstallArtifacts(workRootRef)

    expect(await exists(join(workRootRef, 'node_modules'))).toBe(false)
    expect(await exists(join(workRootRef, '.npm-cache'))).toBe(false)
    expect(await exists(join(workRootRef, 'task.mjs'))).toBe(true)
  })

  test('succeeds when there is nothing to prune', async () => {
    const workRootRef = join(await createWorkspacesRoot(), 'work')
    await mkdir(workRootRef, { recursive: true })

    await expect(pruneSandboxInstallArtifacts(workRootRef)).resolves.toBeUndefined()
  })
})

describe('sweepStaleSandboxRuns', () => {
  test('removes runs past the retention window and keeps recent ones', async () => {
    const workspacesRootRef = await createWorkspacesRoot()
    const nowMs = Date.now()
    const staleRunRef = await createRun({
      ageMs: 30 * DAY_MS,
      nowMs,
      runId: 'run_stale',
      workspacesRootRef,
    })
    const freshRunRef = await createRun({
      ageMs: 1 * DAY_MS,
      nowMs,
      runId: 'run_fresh',
      workspacesRootRef,
    })

    const swept = await sweepStaleSandboxRuns({
      nowMs,
      retentionMs: 7 * DAY_MS,
      workspacesRootRef,
    })

    expect(swept.scannedRunCount).toBe(2)
    expect(swept.removedRunCount).toBe(1)
    expect(swept.reclaimedBytes).toBeGreaterThan(0)
    expect(await exists(staleRunRef)).toBe(false)
    expect(await exists(freshRunRef)).toBe(true)
  })

  test('keeps a run whose sandbox directory was touched inside the window', async () => {
    const workspacesRootRef = await createWorkspacesRoot()
    const nowMs = Date.now()
    const runRef = await createRun({
      ageMs: 30 * DAY_MS,
      nowMs,
      runId: 'run_active',
      workspacesRootRef,
    })
    const recentlyTouchedAt = new Date(nowMs - 60_000)

    await utimes(join(runRef, 'sandboxes', 'sbx_run_active'), recentlyTouchedAt, recentlyTouchedAt)

    const swept = await sweepStaleSandboxRuns({
      nowMs,
      retentionMs: 7 * DAY_MS,
      workspacesRootRef,
    })

    expect(swept.removedRunCount).toBe(0)
    expect(await exists(runRef)).toBe(true)
  })

  test('reports what it would reclaim without deleting on a dry run', async () => {
    const workspacesRootRef = await createWorkspacesRoot()
    const nowMs = Date.now()
    const runRef = await createRun({
      ageMs: 30 * DAY_MS,
      nowMs,
      runId: 'run_stale',
      workspacesRootRef,
    })

    const swept = await sweepStaleSandboxRuns({
      dryRun: true,
      nowMs,
      retentionMs: 7 * DAY_MS,
      workspacesRootRef,
    })

    expect(swept.removedRunCount).toBe(1)
    expect(swept.reclaimedBytes).toBeGreaterThan(0)
    expect(await exists(runRef)).toBe(true)
  })

  test('keeps a protected run even when it is far past retention', async () => {
    const workspacesRootRef = await createWorkspacesRoot()
    const nowMs = Date.now()
    const protectedRunRef = await createRun({
      ageMs: 90 * DAY_MS,
      nowMs,
      runId: 'run_uncommitted_writeback',
      workspacesRootRef,
    })
    const staleRunRef = await createRun({
      ageMs: 90 * DAY_MS,
      nowMs,
      runId: 'run_stale',
      workspacesRootRef,
    })

    const swept = await sweepStaleSandboxRuns({
      nowMs,
      protectedRunIds: new Set(['run_uncommitted_writeback']),
      retentionMs: 7 * DAY_MS,
      workspacesRootRef,
    })

    expect(swept.protectedRunCount).toBe(1)
    expect(swept.removedRunCount).toBe(1)
    expect(await exists(protectedRunRef)).toBe(true)
    expect(await exists(staleRunRef)).toBe(false)
  })

  test('does nothing when retention is disabled', async () => {
    const workspacesRootRef = await createWorkspacesRoot()
    const nowMs = Date.now()
    const runRef = await createRun({
      ageMs: 365 * DAY_MS,
      nowMs,
      runId: 'run_stale',
      workspacesRootRef,
    })

    const swept = await sweepStaleSandboxRuns({
      nowMs,
      retentionMs: 0,
      workspacesRootRef,
    })

    expect(swept.scannedRunCount).toBe(0)
    expect(swept.removedRunCount).toBe(0)
    expect(await exists(runRef)).toBe(true)
  })
})
