import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubUpdateService } from '@main/updates'

const API = 'https://api.github.com/repos/JarJarRen/Arcadia/releases/latest'
const downloads: string[] = []

function release(version: string, assets: unknown[] = []): Response {
  return new Response(JSON.stringify({ tag_name: `v${version}`, assets }), { status: 200 })
}

function asset(name: string, version: string, size = 3, digest?: string): object {
  return {
    name,
    size,
    ...(digest === undefined ? {} : { digest }),
    browser_download_url: `https://github.com/JarJarRen/Arcadia/releases/download/v${version}/${name}`
  }
}

function downloadResponse(
  body: string | null,
  url = 'https://release-assets.githubusercontent.com/asset',
  init?: ResponseInit
): Response {
  const response = new Response(body, init)
  Object.defineProperty(response, 'url', { value: url })
  return response
}

function service(
  currentVersion: string,
  platform: NodeJS.Platform,
  latest: Response,
  downloadsPath = 'C:\\Downloads',
  fetchDownload?: () => Promise<Response>
): GitHubUpdateService {
  const fetcher: typeof fetch = async (input) =>
    String(input) === API ? latest : (await fetchDownload?.()) ?? new Response(null, { status: 404 })
  return new GitHubUpdateService({ currentVersion, platform, downloadsPath, fetch: fetcher })
}

function downloadableService(
  releaseAsset: object,
  fetchDownload: () => Promise<Response>,
  downloadsPath = 'C:\\Downloads'
): GitHubUpdateService {
  return service(
    '0.1.11',
    'win32',
    release('0.1.12', [releaseAsset]),
    downloadsPath,
    fetchDownload
  )
}

afterEach(async () => {
  await Promise.all(downloads.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('GitHubUpdateService', () => {
  it('rejects an invalid installed version', () => {
    expect(
      () =>
        new GitHubUpdateService({
          currentVersion: 'not-a-version',
          platform: 'win32',
          downloadsPath: 'C:\\Downloads'
        })
    ).toThrow('Invalid app version')
  })

  it('finds a newer Windows setup executable', async () => {
    const updates = service(
      '0.1.11',
      'win32',
      release('0.1.12', [
        asset('Arcadia-0.1.12-portable.exe', '0.1.12'),
        asset('Arcadia-Setup-0.1.12.exe', '0.1.12')
      ])
    )

    await expect(updates.check()).resolves.toMatchObject({
      currentVersion: '0.1.11',
      latestVersion: '0.1.12',
      available: true,
      canDownload: true,
      checked: true
    })
  })

  it('selects only the matching versioned x64 deb for Linux', async () => {
    const updates = service(
      '0.1.11',
      'linux',
      release('0.1.12', [
        asset('arcadia_0.1.11_amd64.deb', '0.1.11'),
        asset('Arcadia-0.1.12.AppImage', '0.1.12'),
        asset('Arcadia_0.1.12_amd64.deb', '0.1.12')
      ])
    )

    await expect(updates.check()).resolves.toMatchObject({
      latestVersion: '0.1.12',
      available: true,
      canDownload: true
    })
  })

  it('downloads the Linux Debian package with a deb extension', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'arcadia-update-'))
    downloads.push(directory)
    const updates = service(
      '0.1.11',
      'linux',
      release('0.1.12', [asset('Arcadia_0.1.12_amd64.deb', '0.1.12')]),
      directory,
      async () => {
        const response = new Response('deb', { status: 200 })
        Object.defineProperty(response, 'url', {
          value: 'https://release-assets.githubusercontent.com/asset'
        })
        return response
      }
    )

    await updates.check()
    const file = await updates.download()

    expect(file).toMatch(/Arcadia_0\.1\.12_amd64-[\w-]+\.deb$/)
    await expect(readFile(file, 'utf8')).resolves.toBe('deb')
  })

  it('does not report the same release as an update', async () => {
    const updates = service('0.1.12', 'win32', release('0.1.12'))

    await expect(updates.check()).resolves.toMatchObject({
      available: false,
      canDownload: false,
      checked: true
    })
  })

  it.each([
    ['higher major version', '1.9.9', '2.0.0', true],
    ['higher minor version', '1.1.9', '1.2.0', true],
    ['numeric prerelease identifier', '1.2.3-beta.1', '1.2.3-beta.2', true],
    ['numeric prerelease ordering', '1.2.3-beta.10', '1.2.3-beta.2', false],
    ['text prerelease ordering', '1.2.3-beta', '1.2.3-alpha', false],
    ['stable version over prerelease', '1.2.3-beta.1', '1.2.3', true],
    ['prerelease under stable version', '1.2.3', '1.2.3-beta', false],
    ['longer prerelease is newer', '1.2.3-alpha', '1.2.3-alpha.1', true],
    ['same prerelease', '1.2.3-beta.1', '1.2.3-beta.1', false]
  ])('compares %s semantically', async (_name, current, latest, available) => {
    const updates = service(current, 'win32', release(latest))

    await expect(updates.check()).resolves.toMatchObject({ available })
  })

  it.each([
    ['missing release fields', {}, 'invalid release response'],
    ['invalid version tag', { tag_name: 'latest', assets: [] }, 'invalid version tag']
  ])('rejects GitHub responses with %s', async (_name, body, expectedError) => {
    const updates = service(
      '0.1.11',
      'win32',
      new Response(JSON.stringify(body), { status: 200 })
    )

    await expect(updates.check()).rejects.toThrow(expectedError)
  })

  it('ignores malformed assets while accepting the matching Windows asset', async () => {
    const malformed = [
      null,
      {},
      { name: 7, browser_download_url: 'https://github.com/x', size: 3 },
      { name: 'Arcadia-Setup-0.1.12.exe', browser_download_url: 7, size: 3 },
      { name: 'Arcadia-Setup-0.1.12.exe', browser_download_url: 'https://github.com/x', size: '3' },
      { name: 'Arcadia-Setup-0.1.12.exe', browser_download_url: 'https://github.com/x', size: -1 },
      {
        name: 'Arcadia-Setup-0.1.12.exe',
        browser_download_url: 'https://github.com/x',
        size: 3,
        digest: 7
      },
      asset('Arcadia-Setup-0.1.12.exe', '0.1.12')
    ]
    const updates = service('0.1.11', 'win32', release('0.1.12', malformed))

    await expect(updates.check()).resolves.toMatchObject({ available: true, canDownload: true })
  })

  it('reports a newer release without an asset for the current platform', async () => {
    const updates = service('0.1.11', 'darwin', release('0.1.12'))

    await expect(updates.check()).resolves.toMatchObject({
      available: true,
      canDownload: false
    })
  })

  it('records non-Error failures from the GitHub request', async () => {
    const updates = new GitHubUpdateService({
      currentVersion: '0.1.11',
      platform: 'win32',
      downloadsPath: 'C:\\Downloads',
      fetch: async () => {
        throw 'network unavailable'
      }
    })

    await expect(updates.check()).rejects.toBe('network unavailable')
    expect(updates.getState().error).toBe('network unavailable')
  })

  it('downloads the selected setup file to the downloads folder', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'arcadia-update-'))
    downloads.push(directory)
    const updates = service(
      '0.1.11',
      'win32',
      release('0.1.12', [
        asset(
          'Arcadia-Setup-0.1.12.exe',
          '0.1.12',
          3,
          `sha256:${createHash('sha256').update('exe').digest('hex')}`
        )
      ]),
      directory,
      async () => {
        const response = new Response('exe', { status: 200 })
        Object.defineProperty(response, 'url', {
          value: 'https://release-assets.githubusercontent.com/asset'
        })
        return response
      }
    )

    await updates.check()
    const file = await updates.download()

    expect(file).toMatch(/Arcadia-Setup-0\.1\.12-[\w-]+\.exe$/)
    await expect(readFile(file, 'utf8')).resolves.toBe('exe')
  })

  it('rejects a downloaded installer that fails GitHub SHA-256 verification', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'arcadia-update-'))
    downloads.push(directory)
    const updates = service(
      '0.1.11',
      'win32',
      release('0.1.12', [
        asset('Arcadia-Setup-0.1.12.exe', '0.1.12', 3, `sha256:${'0'.repeat(64)}`)
      ]),
      directory,
      async () => {
        const response = new Response('exe', { status: 200 })
        Object.defineProperty(response, 'url', {
          value: 'https://release-assets.githubusercontent.com/asset'
        })
        return response
      }
    )

    await updates.check()
    await expect(updates.download()).rejects.toThrow('failed its GitHub SHA-256 check')
  })

  it('fails clearly when GitHub is unavailable', async () => {
    const updates = service('0.1.11', 'win32', new Response('unavailable', { status: 503 }))

    await expect(updates.check()).rejects.toThrow('HTTP 503')
    expect(updates.getState()).toMatchObject({ checked: true, available: false })
    expect(updates.getState().error).toContain('HTTP 503')
  })

  it('refuses to download a release asset from a non-GitHub URL', async () => {
    const updates = new GitHubUpdateService({
      currentVersion: '0.1.11',
      platform: 'win32',
      downloadsPath: 'C:\\Downloads',
      fetch: async (input) =>
        String(input) === API
          ? release('0.1.12', [
              {
                name: 'Arcadia-Setup-0.1.12.exe',
                size: 3,
                browser_download_url: 'https://example.com/update.exe'
              }
            ])
          : new Response('exe', { status: 200 })
    })

    await updates.check()
    await expect(updates.download()).rejects.toThrow('unsafe update download URL')
  })

  it('refuses to download before finding a compatible update', async () => {
    const updates = service('0.1.11', 'win32', release('0.1.12'))

    await expect(updates.download()).rejects.toThrow('no downloadable update')
  })

  it('rejects update files beyond the advertised maximum size', async () => {
    const updates = downloadableService(
      asset('Arcadia-Setup-0.1.12.exe', '0.1.12', 1_000_000_001),
      async () => downloadResponse('exe')
    )
    await updates.check()

    await expect(updates.download()).rejects.toThrow('larger than the allowed download size')
  })

  it('rejects malformed SHA-256 metadata before downloading', async () => {
    const updates = downloadableService(
      asset('Arcadia-Setup-0.1.12.exe', '0.1.12', 3, 'sha1:wrong'),
      async () => downloadResponse('exe')
    )
    await updates.check()

    await expect(updates.download()).rejects.toThrow('invalid SHA-256 digest')
  })

  it.each([
    ['HTTP error', downloadResponse('missing', undefined, { status: 404 }), 'HTTP 404'],
    ['empty response body', downloadResponse(null), 'HTTP 200'],
    ['untrusted redirect', downloadResponse('exe', 'https://example.com/installer'), 'untrusted host'],
    [
      'oversized content length',
      downloadResponse('exe', undefined, { headers: { 'content-length': '1000000001' } }),
      'larger than the allowed download size'
    ]
  ])('rejects a bad download response: %s', async (_name, response, reason) => {
    const updates = downloadableService(
      asset('Arcadia-Setup-0.1.12.exe', '0.1.12'),
      async () => response
    )
    await updates.check()

    await expect(updates.download()).rejects.toThrow(reason)
  })

  it('rejects empty downloaded data', async () => {
    const updates = downloadableService(
      asset('Arcadia-Setup-0.1.12.exe', '0.1.12', 0),
      async () => downloadResponse('')
    )
    await updates.check()

    await expect(updates.download()).rejects.toThrow('empty update file')
  })

  it('rejects a download whose size differs from GitHub metadata', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'arcadia-update-'))
    downloads.push(directory)
    const updates = downloadableService(
      asset('Arcadia-Setup-0.1.12.exe', '0.1.12', 4),
      async () => downloadResponse('exe'),
      directory
    )
    await updates.check()

    await expect(updates.download()).rejects.toThrow('size does not match')
  })
})
