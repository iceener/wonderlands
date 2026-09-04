import { loadConfig } from '../src/app/config'
import { loadEnvFileIntoProcess } from '../src/app/load-env'
import { pruneStaleGardenBuildArtifacts } from '../src/application/garden/garden-build-retention'
import { createDatabaseClient } from '../src/db/client'

const parseCountArgument = (fallbackCount: number): number => {
  const flag = process.argv.find((value) => value.startsWith('--keep='))

  if (!flag) {
    return fallbackCount
  }

  const parsed = Number.parseInt(flag.slice('--keep='.length), 10)

  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid --keep value: ${flag}`)
  }

  return parsed
}

const toMegabytes = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`

loadEnvFileIntoProcess()

const config = loadConfig()
const keepCompletedCount = parseCountArgument(config.garden.buildArtifactKeepCount)
const dryRun = process.argv.includes('--dry-run')
const db = createDatabaseClient(config)

if (keepCompletedCount === 0) {
  console.info(
    'Retention is 0 completed builds, which disables pruning. Pass --keep=<n> to override.',
  )
  process.exit(0)
}

try {
  console.info(
    `${dryRun ? 'Listing' : 'Pruning'} Garden build directories, keeping ${keepCompletedCount} most recent completed build(s) per site under ${config.files.storage.root}...`,
  )

  const pruned = await pruneStaleGardenBuildArtifacts({
    db,
    dryRun,
    fileStorageRoot: config.files.storage.root,
    keepCompletedCount,
    onRemoved: ({ bytes, buildRef }) => {
      console.info(`  ${dryRun ? 'would remove' : 'removed'} ${buildRef} (${toMegabytes(bytes)})`)
    },
  })

  if (!pruned.ok) {
    throw new Error(pruned.error.message)
  }

  console.info(
    `Scanned ${pruned.value.scannedBuildCount} build(s); ${dryRun ? 'would reclaim' : 'reclaimed'} ${toMegabytes(pruned.value.reclaimedBytes)} from ${pruned.value.removedBuildCount} stale build(s) and ${pruned.value.removedSiteCount} orphan site(s).`,
  )
} finally {
  db.close()
}
