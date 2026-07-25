import { loadConfig } from '../src/app/config'
import { loadEnvFileIntoProcess } from '../src/app/load-env'
import { createSandboxExecutionRepository } from '../src/application/persistence/repositories'
import { sweepStaleSandboxRuns } from '../src/application/sandbox/sandbox-storage'
import { toWorkspaceBaseRoot } from '../src/application/workspaces/workspace-service'
import { createDatabaseClient } from '../src/db/client'

const parseDaysArgument = (fallbackDays: number): number => {
  const flag = process.argv.find((value) => value.startsWith('--days='))

  if (!flag) {
    return fallbackDays
  }

  const parsed = Number.parseInt(flag.slice('--days='.length), 10)

  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid --days value: ${flag}`)
  }

  return parsed
}

const toMegabytes = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`

loadEnvFileIntoProcess()

const config = loadConfig()
const days = parseDaysArgument(config.sandbox.runRetentionDays)
const dryRun = process.argv.includes('--dry-run')
const workspacesRootRef = toWorkspaceBaseRoot(config.files.storage.root)

if (days === 0) {
  console.info('Retention is 0 days, which disables pruning. Pass --days=<n> to override.')
  process.exit(0)
}

const retainedRunIds = createSandboxExecutionRepository(
  createDatabaseClient(config),
).listRunIdsWithRetainedSandboxWorkGlobal()

if (!retainedRunIds.ok) {
  throw new Error(retainedRunIds.error.message)
}

console.info(
  `${dryRun ? 'Listing' : 'Pruning'} sandbox runs older than ${days} day(s) under ${workspacesRootRef}...`,
)
console.info(
  `Protecting ${retainedRunIds.value.length} run(s) with unfinished executions or uncommitted write-backs.`,
)

const swept = await sweepStaleSandboxRuns({
  dryRun,
  nowMs: Date.now(),
  onRemoved: ({ bytes, runRef }) => {
    console.info(`  ${dryRun ? 'would remove' : 'removed'} ${runRef} (${toMegabytes(bytes)})`)
  },
  protectedRunIds: new Set<string>(retainedRunIds.value),
  retentionMs: days * 24 * 60 * 60 * 1000,
  workspacesRootRef,
})

console.info(
  `Scanned ${swept.scannedRunCount} run(s); skipped ${swept.protectedRunCount} protected run(s); ${dryRun ? 'would reclaim' : 'reclaimed'} ${toMegabytes(swept.reclaimedBytes)} from ${swept.removedRunCount} stale run(s).`,
)
