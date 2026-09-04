import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  removeUnkeptGardenBuildDirectories,
  sweepGardenBuildArtifacts,
} from '../src/application/garden/garden-build-storage'

const tempRoots: string[] = []

const createRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'wl-garden-build-storage-'))
  tempRoots.push(root)
  return root
}

const createBuild = async (buildsRootRef: string, buildId: string, bytes = 32): Promise<string> => {
  const buildRef = join(buildsRootRef, buildId)
  await mkdir(join(buildRef, 'public'), { recursive: true })
  await writeFile(join(buildRef, 'public', 'index.html'), 'x'.repeat(bytes), 'utf8')
  return buildRef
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

describe('removeUnkeptGardenBuildDirectories', () => {
  test('removes unkept build directories and keeps the live set', async () => {
    const buildsRootRef = join(await createRoot(), 'gst_live', 'builds')
    const keptRef = await createBuild(buildsRootRef, 'gbd_keep')
    const staleRef = await createBuild(buildsRootRef, 'gbd_stale', 64)

    const swept = await removeUnkeptGardenBuildDirectories({
      buildsRootRef,
      keepBuildIds: new Set(['gbd_keep']),
    })

    expect(swept.scannedBuildCount).toBe(2)
    expect(swept.removedBuildCount).toBe(1)
    expect(swept.reclaimedBytes).toBeGreaterThan(0)
    expect(await exists(keptRef)).toBe(true)
    expect(await exists(staleRef)).toBe(false)
  })

  test('dry-run reports reclaimable bytes without deleting', async () => {
    const buildsRootRef = join(await createRoot(), 'gst_dry', 'builds')
    const staleRef = await createBuild(buildsRootRef, 'gbd_stale')

    const swept = await removeUnkeptGardenBuildDirectories({
      buildsRootRef,
      dryRun: true,
      keepBuildIds: new Set(),
    })

    expect(swept.removedBuildCount).toBe(1)
    expect(await exists(staleRef)).toBe(true)
  })
})

describe('sweepGardenBuildArtifacts', () => {
  test('removes orphan site trees that are not in the keep map', async () => {
    const gardenSitesRootRef = join(await createRoot(), 'garden-sites')
    const knownBuildsRoot = join(gardenSitesRootRef, 'gst_known', 'builds')
    const orphanSiteRoot = join(gardenSitesRootRef, 'gst_orphan')
    const knownKeepRef = await createBuild(knownBuildsRoot, 'gbd_keep')
    await createBuild(knownBuildsRoot, 'gbd_old')
    await createBuild(join(orphanSiteRoot, 'builds'), 'gbd_orphan')

    const swept = await sweepGardenBuildArtifacts({
      gardenSitesRootRef,
      keepBuildIdsBySiteId: new Map([['gst_known', new Set(['gbd_keep'])]]),
    })

    expect(swept.removedBuildCount).toBe(2)
    expect(swept.removedSiteCount).toBe(1)
    expect(await exists(knownKeepRef)).toBe(true)
    expect(await exists(orphanSiteRoot)).toBe(false)
  })
})
