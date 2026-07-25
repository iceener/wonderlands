import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

// Package installs are never reused across executions: staging wipes the whole
// sandbox directory before every run, and write-backs can only source paths the
// script produced. Dropping them once the run finishes keeps the run tree small
// without touching anything a later write-back or artifact promotion reads.
const INSTALL_ARTIFACT_DIRECTORY_NAMES = ['node_modules', '.npm-cache'] as const

export interface StaleSandboxRunSweepResult {
  protectedRunCount: number
  reclaimedBytes: number
  removedRunCount: number
  scannedRunCount: number
}

const statOrNull = async (path: string) => {
  try {
    return await stat(path)
  } catch {
    return null
  }
}

const readDirectoryEntries = async (path: string) => {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch {
    return []
  }
}

const measureDirectoryBytes = async (path: string): Promise<number> => {
  const entries = await readDirectoryEntries(path)
  let total = 0

  for (const entry of entries) {
    const entryPath = join(path, entry.name)

    if (entry.isDirectory()) {
      total += await measureDirectoryBytes(entryPath)
      continue
    }

    if (entry.isFile()) {
      const entryStat = await statOrNull(entryPath)
      total += entryStat?.size ?? 0
    }
  }

  return total
}

// A run directory's own mtime only moves when its direct children change, so a
// sandbox writing deep inside would look older than it is. Checking the sandbox
// directories too keeps the newest-touch estimate honest.
const resolveRunLastTouchedMs = async (runRef: string): Promise<number | null> => {
  const runStat = await statOrNull(runRef)

  if (!runStat?.isDirectory()) {
    return null
  }

  const sandboxesRef = join(runRef, 'sandboxes')
  let lastTouchedMs = runStat.mtimeMs

  for (const entry of await readDirectoryEntries(sandboxesRef)) {
    if (!entry.isDirectory()) {
      continue
    }

    const sandboxStat = await statOrNull(join(sandboxesRef, entry.name))

    if (sandboxStat && sandboxStat.mtimeMs > lastTouchedMs) {
      lastTouchedMs = sandboxStat.mtimeMs
    }
  }

  return lastTouchedMs
}

export const pruneSandboxInstallArtifacts = async (workRootRef: string): Promise<void> => {
  for (const directoryName of INSTALL_ARTIFACT_DIRECTORY_NAMES) {
    await rm(join(workRootRef, directoryName), {
      force: true,
      recursive: true,
    })
  }
}

const listWorkspaceRunRoots = async (workspacesRootRef: string): Promise<string[]> => {
  const runRoots: string[] = []

  for (const tenantEntry of await readDirectoryEntries(workspacesRootRef)) {
    if (!tenantEntry.isDirectory()) {
      continue
    }

    const tenantRef = join(workspacesRootRef, tenantEntry.name)

    for (const accountEntry of await readDirectoryEntries(tenantRef)) {
      if (!accountEntry.isDirectory()) {
        continue
      }

      runRoots.push(join(tenantRef, accountEntry.name, 'runs'))
    }
  }

  return runRoots
}

export const sweepStaleSandboxRuns = async (input: {
  dryRun?: boolean
  nowMs: number
  onRemoved?: (removed: { bytes: number; runRef: string }) => void
  // Run ids that must survive regardless of age. Age alone cannot tell whether
  // a run still matters: a write-back can stay approved-but-unapplied for days,
  // and committing it reads its source straight out of the sandbox directory.
  protectedRunIds?: ReadonlySet<string>
  retentionMs: number
  workspacesRootRef: string
}): Promise<StaleSandboxRunSweepResult> => {
  const result: StaleSandboxRunSweepResult = {
    protectedRunCount: 0,
    reclaimedBytes: 0,
    removedRunCount: 0,
    scannedRunCount: 0,
  }

  if (input.retentionMs <= 0) {
    return result
  }

  for (const runsRootRef of await listWorkspaceRunRoots(input.workspacesRootRef)) {
    for (const runEntry of await readDirectoryEntries(runsRootRef)) {
      if (!runEntry.isDirectory()) {
        continue
      }

      const runRef = join(runsRootRef, runEntry.name)
      const lastTouchedMs = await resolveRunLastTouchedMs(runRef)

      if (lastTouchedMs === null) {
        continue
      }

      result.scannedRunCount += 1

      if (input.protectedRunIds?.has(runEntry.name)) {
        result.protectedRunCount += 1
        continue
      }

      if (input.nowMs - lastTouchedMs < input.retentionMs) {
        continue
      }

      const bytes = await measureDirectoryBytes(runRef)

      if (!input.dryRun) {
        await rm(runRef, {
          force: true,
          recursive: true,
        })
      }

      result.reclaimedBytes += bytes
      result.removedRunCount += 1
      input.onRemoved?.({
        bytes,
        runRef,
      })
    }
  }

  return result
}
