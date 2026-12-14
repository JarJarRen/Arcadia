import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubUpdateService } from '@main/updates'

const API = 'https://api.github.com/repos/JarJarRen/Arcadia/releases/latest'
const downloads: string[] = []

function release(version: string, assets: object[] = []): Response {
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

afterEach(async () => {
  await Promise.all(downloads.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('GitHubUpdateService', () => {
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
})
