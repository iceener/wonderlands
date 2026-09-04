import type { AppDatabase } from '../../db/client'
import type { GardenBuildRecord } from '../../domain/garden/garden-build-repository'
import type { GardenSiteRecord } from '../../domain/garden/garden-site-repository'
import type { DomainError } from '../../shared/errors'
import type { GardenSiteId } from '../../shared/ids'
import { err, ok, type Result } from '../../shared/result'
import {
  createGardenBuildRepository,
  createGardenSiteRepository,
} from '../persistence/repositories'
import {
  type GardenBuildArtifactSweepResult,
  type GardenBuildDirectorySweepResult,
  listGardenSiteDirectoryNames,
  removeUnkeptGardenBuildDirectories,
  sweepGardenBuildArtifacts,
  toGardenSiteBuildsRoot,
  toGardenSitesRoot,
} from './garden-build-storage'

export const DEFAULT_GARDEN_BUILD_ARTIFACT_KEEP_COUNT = 2

const inProgressStatuses = new Set<GardenBuildRecord['status']>(['queued', 'running'])

const toOwnerScope = (site: GardenSiteRecord) => ({
  accountId: site.updatedByAccountId,
  role: 'owner' as const,
  tenantId: site.tenantId,
})

export const resolveKeptGardenBuildIds = (input: {
  builds: readonly GardenBuildRecord[]
  keepCompletedCount: number
  site: Pick<GardenSiteRecord, 'currentBuildId' | 'currentPublishedBuildId'>
}): Set<string> => {
  const kept = new Set<string>()

  if (input.site.currentBuildId) {
    kept.add(input.site.currentBuildId)
  }

  if (input.site.currentPublishedBuildId) {
    kept.add(input.site.currentPublishedBuildId)
  }

  for (const build of input.builds) {
    if (inProgressStatuses.has(build.status)) {
      kept.add(build.id)
    }
  }

  const completedNewestFirst = input.builds
    .filter((build) => build.status === 'completed')
    .slice()
    .sort((left, right) => {
      const createdAtOrder = right.createdAt.localeCompare(left.createdAt)

      if (createdAtOrder !== 0) {
        return createdAtOrder
      }

      return left.id.localeCompare(right.id)
    })

  for (const build of completedNewestFirst.slice(0, input.keepCompletedCount)) {
    kept.add(build.id)
  }

  return kept
}

const resolveSiteKeepSet = (
  site: GardenSiteRecord,
  builds: readonly GardenBuildRecord[],
  keepCompletedCount: number,
): Set<string> =>
  resolveKeptGardenBuildIds({
    builds,
    keepCompletedCount,
    site,
  })

export const pruneGardenBuildArtifactsForSite = async (input: {
  db: AppDatabase
  dryRun?: boolean
  fileStorageRoot: string
  keepCompletedCount: number
  onRemoved?: (removed: { bytes: number; buildRef: string }) => void
  siteId: GardenSiteId
}): Promise<Result<GardenBuildDirectorySweepResult, DomainError>> => {
  if (input.keepCompletedCount <= 0) {
    return ok({
      reclaimedBytes: 0,
      removedBuildCount: 0,
      scannedBuildCount: 0,
    })
  }

  const site = createGardenSiteRepository(input.db).findById(input.siteId)

  if (!site.ok) {
    return site
  }

  if (!site.value) {
    return ok({
      reclaimedBytes: 0,
      removedBuildCount: 0,
      scannedBuildCount: 0,
    })
  }

  const builds = createGardenBuildRepository(input.db).listBySiteId(
    toOwnerScope(site.value),
    site.value.id,
  )

  if (!builds.ok) {
    return builds
  }

  try {
    const swept = await removeUnkeptGardenBuildDirectories({
      buildsRootRef: toGardenSiteBuildsRoot(input.fileStorageRoot, site.value.id),
      dryRun: input.dryRun,
      keepBuildIds: resolveSiteKeepSet(site.value, builds.value, input.keepCompletedCount),
      onRemoved: input.onRemoved,
    })

    return ok(swept)
  } catch (error) {
    return err({
      message: `failed to prune garden build artifacts for site ${input.siteId}: ${error instanceof Error ? error.message : 'Unknown garden build prune failure'}`,
      type: 'conflict',
    })
  }
}

export const pruneStaleGardenBuildArtifacts = async (input: {
  db: AppDatabase
  dryRun?: boolean
  fileStorageRoot: string
  keepCompletedCount: number
  onRemoved?: (removed: { bytes: number; buildRef: string }) => void
}): Promise<Result<GardenBuildArtifactSweepResult, DomainError>> => {
  if (input.keepCompletedCount <= 0) {
    return ok({
      reclaimedBytes: 0,
      removedBuildCount: 0,
      removedSiteCount: 0,
      scannedBuildCount: 0,
    })
  }

  const siteRepository = createGardenSiteRepository(input.db)
  const buildRepository = createGardenBuildRepository(input.db)
  const gardenSitesRootRef = toGardenSitesRoot(input.fileStorageRoot)
  const keepBuildIdsBySiteId = new Map<string, ReadonlySet<string>>()

  try {
    const siteDirectoryNames = await listGardenSiteDirectoryNames(gardenSitesRootRef)

    for (const siteDirectoryName of siteDirectoryNames) {
      const site = siteRepository.findById(siteDirectoryName as GardenSiteId)

      if (!site.ok) {
        return site
      }

      if (!site.value) {
        // Leave unknown site dirs out of the keep map so the sweeper removes the whole tree.
        continue
      }

      const builds = buildRepository.listBySiteId(toOwnerScope(site.value), site.value.id)

      if (!builds.ok) {
        return builds
      }

      keepBuildIdsBySiteId.set(
        siteDirectoryName,
        resolveSiteKeepSet(site.value, builds.value, input.keepCompletedCount),
      )
    }

    const swept = await sweepGardenBuildArtifacts({
      dryRun: input.dryRun,
      gardenSitesRootRef,
      keepBuildIdsBySiteId,
      onRemoved: input.onRemoved,
    })

    return ok(swept)
  } catch (error) {
    return err({
      message: `failed to prune stale garden build artifacts: ${error instanceof Error ? error.message : 'Unknown garden build prune failure'}`,
      type: 'conflict',
    })
  }
}
