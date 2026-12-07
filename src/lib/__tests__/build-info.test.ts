import { describe, expect, it } from 'vitest'
import { computeBuildInfo, formatBuildDate } from '../build-info'

const NOW = new Date('2026-12-07T13:32:00.000Z')
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

describe('computeBuildInfo', () => {
  it('construit la version à partir de package.json et du commit Vercel', () => {
    const info = computeBuildInfo(
      '0.1.0',
      {
        VERCEL_GIT_COMMIT_SHA: SHA,
        VERCEL_GIT_COMMIT_REF: 'dev',
        VERCEL_GIT_REPO_OWNER: 'mathieusab',
        VERCEL_GIT_REPO_SLUG: 'bandmanager',
        VERCEL_ENV: 'preview',
      },
      {},
      NOW,
    )

    expect(info).toEqual({
      version: '0.1.0+a1b2c3d',
      semver: '0.1.0',
      commit: 'a1b2c3d',
      branch: 'dev',
      environment: 'preview',
      builtAt: '2026-12-07T13:32:00.000Z',
      commitUrl: `https://github.com/mathieusab/bandmanager/commit/${SHA}`,
    })
  })

  it('change de numéro à chaque nouveau commit', () => {
    const a = computeBuildInfo('0.1.0', { VERCEL_GIT_COMMIT_SHA: 'aaaaaaa1' }, {}, NOW)
    const b = computeBuildInfo('0.1.0', { VERCEL_GIT_COMMIT_SHA: 'bbbbbbb2' }, {}, NOW)
    expect(a.version).not.toBe(b.version)
  })

  it('utilise le dépôt git local hors Vercel', () => {
    const info = computeBuildInfo('0.2.0', {}, { sha: SHA, branch: 'feat/x' }, NOW)
    expect(info.version).toBe('0.2.0+a1b2c3d')
    expect(info.branch).toBe('feat/x')
    expect(info.environment).toBe('local')
    expect(info.commitUrl).toBe(`https://github.com/mathieusab/bandmanager/commit/${SHA}`)
  })

  it('reste lisible sans git ni Vercel', () => {
    const info = computeBuildInfo('0.1.0', {}, { sha: null, branch: null }, NOW)
    expect(info.version).toBe('0.1.0+local')
    expect(info.branch).toBeNull()
    expect(info.commitUrl).toBeNull()
  })
})

describe('formatBuildDate', () => {
  it('affiche la date en heure de Paris', () => {
    expect(formatBuildDate('2026-12-07T13:32:00.000Z')).toBe('7 déc. 2026, 14:32')
  })

  it('renvoie la valeur brute si la date est invalide', () => {
    expect(formatBuildDate('pas une date')).toBe('pas une date')
  })
})
