import { describe, expect, test } from 'vitest'
import { resolveKeptGardenBuildIds } from '../src/application/garden/garden-build-retention'
import type { GardenBuildRecord } from '../src/domain/garden/garden-build-repository'
import { asAccountId, asGardenBuildId, asGardenSiteId, asTenantId } from '../src/shared/ids'

const siteId = asGardenSiteId('gst_site')
const tenantId = asTenantId('ten_site')
const accountId = asAccountId('acc_site')

const build = (
  id: string,
  status: GardenBuildRecord['status'],
  createdAt: string,
): GardenBuildRecord => ({
  completedAt: status === 'completed' || status === 'failed' ? createdAt : null,
  configFingerprintSha256: null,
  createdAt,
  errorMessage: null,
  id: asGardenBuildId(id),
  manifestJson: null,
  protectedArtifactRoot: null,
  protectedPageCount: 0,
  publicArtifactRoot: null,
  publicPageCount: 0,
  requestedByAccountId: accountId,
  siteId,
  sourceFingerprintSha256: null,
  startedAt: createdAt,
  status,
  tenantId,
  triggerKind: 'manual',
  warningCount: 0,
})

describe('resolveKeptGardenBuildIds', () => {
  test('keeps the newest completed builds plus live preview and published pointers', () => {
    const newest = build('gbd_newest', 'completed', '2026-09-03T00:00:00.000Z')
    const previous = build('gbd_previous', 'completed', '2026-09-02T00:00:00.000Z')
    const published = build('gbd_published', 'completed', '2026-08-01T00:00:00.000Z')
    const stale = build('gbd_stale', 'completed', '2026-07-01T00:00:00.000Z')
    const failed = build('gbd_failed', 'failed', '2026-09-04T00:00:00.000Z')

    const kept = resolveKeptGardenBuildIds({
      builds: [newest, previous, published, stale, failed],
      keepCompletedCount: 2,
      site: {
        currentBuildId: newest.id,
        currentPublishedBuildId: published.id,
      },
    })

    expect([...kept].sort()).toEqual(['gbd_newest', 'gbd_previous', 'gbd_published'].sort())
  })

  test('always keeps in-progress builds even when they are not current', () => {
    const running = build('gbd_running', 'running', '2026-09-04T00:00:00.000Z')
    const queued = build('gbd_queued', 'queued', '2026-09-04T00:00:01.000Z')
    const current = build('gbd_current', 'completed', '2026-09-01T00:00:00.000Z')

    const kept = resolveKeptGardenBuildIds({
      builds: [running, queued, current],
      keepCompletedCount: 1,
      site: {
        currentBuildId: current.id,
        currentPublishedBuildId: current.id,
      },
    })

    expect(kept.has(running.id)).toBe(true)
    expect(kept.has(queued.id)).toBe(true)
    expect(kept.has(current.id)).toBe(true)
  })

  test('keepCompletedCount 0 still retains live pointers', () => {
    const current = build('gbd_current', 'completed', '2026-09-03T00:00:00.000Z')
    const extra = build('gbd_extra', 'completed', '2026-09-02T00:00:00.000Z')

    const kept = resolveKeptGardenBuildIds({
      builds: [current, extra],
      keepCompletedCount: 0,
      site: {
        currentBuildId: current.id,
        currentPublishedBuildId: current.id,
      },
    })

    expect([...kept]).toEqual(['gbd_current'])
  })
})
