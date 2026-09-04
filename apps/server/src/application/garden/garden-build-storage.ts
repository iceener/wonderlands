import { readdir, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export interface GardenBuildDirectorySweepResult {
  reclaimedBytes: number
  removedBuildCount: number
  scannedBuildCount: number
}

export interface GardenBuildArtifactSweepResult extends GardenBuildDirectorySweepResult {
  removedSiteCount: number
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

export const toGardenSitesRoot = (fileStorageRoot: string): string =>
  resolve(fileStorageRoot, '..', 'garden-sites')

export const toGardenSiteBuildsRoot = (fileStorageRoot: string, siteId: string): string =>
  resolve(toGardenSitesRoot(fileStorageRoot), siteId, 'builds')

export const toGardenBuildArtifactRoot = (
  fileStorageRoot: string,
  siteId: string,
  buildId: string,
): string => resolve(toGardenSiteBuildsRoot(fileStorageRoot, siteId), buildId)

export const listGardenSiteDirectoryNames = async (
  gardenSitesRootRef: string,
): Promise<string[]> => {
  const names: string[] = []

  for (const entry of await readDirectoryEntries(gardenSitesRootRef)) {
    if (entry.isDirectory()) {
      names.push(entry.name)
    }
  }

  return names
}

export const removeUnkeptGardenBuildDirectories = async (input: {
  buildsRootRef: string
  dryRun?: boolean
  keepBuildIds: ReadonlySet<string>
  onRemoved?: (removed: { bytes: number; buildRef: string }) => void
}): Promise<GardenBuildDirectorySweepResult> => {
  const result: GardenBuildDirectorySweepResult = {
    reclaimedBytes: 0,
    removedBuildCount: 0,
    scannedBuildCount: 0,
  }

  for (const buildEntry of await readDirectoryEntries(input.buildsRootRef)) {
    if (!buildEntry.isDirectory()) {
      continue
    }

    result.scannedBuildCount += 1

    if (input.keepBuildIds.has(buildEntry.name)) {
      continue
    }

    const buildRef = join(input.buildsRootRef, buildEntry.name)
    const bytes = await measureDirectoryBytes(buildRef)

    if (!input.dryRun) {
      await rm(buildRef, {
        force: true,
        recursive: true,
      })
    }

    result.reclaimedBytes += bytes
    result.removedBuildCount += 1
    input.onRemoved?.({
      bytes,
      buildRef,
    })
  }

  return result
}

export const sweepGardenBuildArtifacts = async (input: {
  dryRun?: boolean
  gardenSitesRootRef: string
  keepBuildIdsBySiteId: ReadonlyMap<string, ReadonlySet<string>>
  onRemoved?: (removed: { bytes: number; buildRef: string }) => void
}): Promise<GardenBuildArtifactSweepResult> => {
  const result: GardenBuildArtifactSweepResult = {
    reclaimedBytes: 0,
    removedBuildCount: 0,
    removedSiteCount: 0,
    scannedBuildCount: 0,
  }

  for (const siteEntry of await readDirectoryEntries(input.gardenSitesRootRef)) {
    if (!siteEntry.isDirectory()) {
      continue
    }

    const siteRootRef = join(input.gardenSitesRootRef, siteEntry.name)
    const keepBuildIds = input.keepBuildIdsBySiteId.get(siteEntry.name)

    if (keepBuildIds === undefined) {
      const buildsRootRef = join(siteRootRef, 'builds')
      const buildEntries = (await readDirectoryEntries(buildsRootRef)).filter((entry) =>
        entry.isDirectory(),
      )
      const bytes = await measureDirectoryBytes(siteRootRef)

      result.scannedBuildCount += buildEntries.length
      result.removedBuildCount += buildEntries.length
      result.reclaimedBytes += bytes
      result.removedSiteCount += 1

      if (!input.dryRun) {
        await rm(siteRootRef, {
          force: true,
          recursive: true,
        })
      }

      for (const buildEntry of buildEntries) {
        input.onRemoved?.({
          bytes: 0,
          buildRef: join(buildsRootRef, buildEntry.name),
        })
      }

      continue
    }

    const swept = await removeUnkeptGardenBuildDirectories({
      buildsRootRef: join(siteRootRef, 'builds'),
      dryRun: input.dryRun,
      keepBuildIds,
      onRemoved: input.onRemoved,
    })

    result.reclaimedBytes += swept.reclaimedBytes
    result.removedBuildCount += swept.removedBuildCount
    result.scannedBuildCount += swept.scannedBuildCount
  }

  return result
}
