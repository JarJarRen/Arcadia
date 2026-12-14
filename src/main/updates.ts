import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { UpdateInfo } from '@shared/ipc'

const RELEASE_API = 'https://api.github.com/repos/JarJarRen/Arcadia/releases/latest'
const MAX_UPDATE_BYTES = 1_000_000_000
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000

interface ReleaseAsset {
  name: string
  browserDownloadUrl: string
  size: number
  digest?: string
}

interface Release {
  version: string
  assets: ReleaseAsset[]
}

interface Version {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

interface UpdateServiceOptions {
  currentVersion: string
  platform: NodeJS.Platform
  downloadsPath: string
  fetch?: typeof fetch
}

function parseVersion(value: string): Version | undefined {
  const match =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      value.replace(/^v/, '')
    )
  if (match === null) return undefined

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4]?.split('.') ?? []
  }
}

function comparePrerelease(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) {
    return left.length === right.length ? 0 : left.length === 0 ? 1 : -1
  }

  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const a = left[index]!
    const b = right[index]!
    if (a === b) continue

    const aNumber = /^\d+$/.test(a)
    const bNumber = /^\d+$/.test(b)
    if (aNumber && bNumber) return Number(a) < Number(b) ? -1 : 1
    if (aNumber !== bNumber) return aNumber ? -1 : 1
    return a < b ? -1 : 1
  }

  return left.length === right.length ? 0 : left.length < right.length ? -1 : 1
}

function isNewer(latest: Version, current: Version): boolean {
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (latest[key] !== current[key]) return latest[key] > current[key]
  }
  return comparePrerelease(latest.prerelease, current.prerelease) > 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseRelease(value: unknown): Release {
  if (!isRecord(value) || typeof value.tag_name !== 'string' || !Array.isArray(value.assets)) {
    throw new Error('GitHub returned an invalid release response.')
  }

  const version = value.tag_name.replace(/^v/, '')
  if (parseVersion(version) === undefined) {
    throw new Error('The latest GitHub release has an invalid version tag.')
  }

  const assets: ReleaseAsset[] = []
  for (const rawAsset of value.assets) {
    if (
      !isRecord(rawAsset) ||
      typeof rawAsset.name !== 'string' ||
      typeof rawAsset.browser_download_url !== 'string' ||
      typeof rawAsset.size !== 'number' ||
      !Number.isSafeInteger(rawAsset.size) ||
      rawAsset.size < 0 ||
      (rawAsset.digest !== undefined &&
        rawAsset.digest !== null &&
        typeof rawAsset.digest !== 'string')
    ) {
      continue
    }

    assets.push({
      name: rawAsset.name,
      browserDownloadUrl: rawAsset.browser_download_url,
      size: rawAsset.size,
      ...(typeof rawAsset.digest === 'string' ? { digest: rawAsset.digest } : {})
    })
  }

  return { version, assets }
}

function findPlatformAsset(release: Release, platform: NodeJS.Platform): ReleaseAsset | undefined {
  if (platform === 'win32') {
    return release.assets.find((asset) => asset.name === `Arcadia-Setup-${release.version}.exe`)
  }
  if (platform === 'linux') {
    const expected = new RegExp(
      `^arcadia[_-]${release.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[_-](?:amd64|x64)\\.deb$`,
      'i'
    )
    return release.assets.find((asset) => expected.test(asset.name))
  }
  return undefined
}

function isSafeDownloadUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      url.pathname.startsWith('/JarJarRen/Arcadia/releases/download/')
    )
  } catch {
    return false
  }
}

function isSafeRedirectUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'))
    )
  } catch {
    return false
  }
}

export class GitHubUpdateService {
  private readonly currentVersion: string
  private readonly current: Version
  private readonly platform: NodeJS.Platform
  private readonly downloadsPath: string
  private readonly fetcher: typeof fetch
  private release: Release | undefined
  private asset: ReleaseAsset | undefined
  private info: UpdateInfo

  constructor(options: UpdateServiceOptions) {
    const current = parseVersion(options.currentVersion)
    if (current === undefined) throw new Error(`Invalid app version: ${options.currentVersion}`)
    this.currentVersion = options.currentVersion
    this.current = current
    this.platform = options.platform
    this.downloadsPath = options.downloadsPath
    this.fetcher = options.fetch ?? fetch
    this.info = {
      currentVersion: options.currentVersion,
      available: false,
      canDownload: false,
      checked: false
    }
  }

  getState(): UpdateInfo {
    return { ...this.info }
  }

  async check(): Promise<UpdateInfo> {
    try {
      const response = await this.fetcher(RELEASE_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Arcadia-update-check'
        },
        signal: AbortSignal.timeout(15_000)
      })
      if (!response.ok) {
        throw new Error(`GitHub returned HTTP ${response.status} while checking for updates.`)
      }

      const release = parseRelease(await response.json())
      const latest = parseVersion(release.version)
      if (latest === undefined) throw new Error('The latest GitHub release has an invalid version.')

      const available = isNewer(latest, this.current)
      this.release = available ? release : undefined
      this.asset = available ? findPlatformAsset(release, this.platform) : undefined
      this.info = {
        currentVersion: this.currentVersion,
        latestVersion: release.version,
        available,
        canDownload: this.asset !== undefined,
        checked: true
      }
      return this.getState()
    } catch (error) {
      this.info = {
        currentVersion: this.currentVersion,
        available: false,
        canDownload: false,
        checked: true,
        error: error instanceof Error ? error.message : String(error)
      }
      this.release = undefined
      this.asset = undefined
      throw error
    }
  }

  async download(): Promise<string> {
    const release = this.release
    const asset = this.asset
    if (!this.info.checked || !this.info.available || release === undefined || asset === undefined) {
      throw new Error('There is no downloadable update for this platform.')
    }
    if (asset.size > MAX_UPDATE_BYTES) {
      throw new Error('The update file is larger than the allowed download size.')
    }
    if (!isSafeDownloadUrl(asset.browserDownloadUrl)) {
      throw new Error('GitHub returned an unsafe update download URL.')
    }
    const expectedDigest = asset.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1]
    if (asset.digest !== undefined && expectedDigest === undefined) {
      throw new Error('GitHub returned an invalid SHA-256 digest for the update.')
    }

    const response = await this.fetcher(asset.browserDownloadUrl, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    })
    if (!response.ok || response.body === null) {
      throw new Error(`The update download failed with HTTP ${response.status}.`)
    }
    if (!isSafeRedirectUrl(response.url)) {
      throw new Error('GitHub redirected the update download to an untrusted host.')
    }
    const contentLength = response.headers.get('content-length')
    if (contentLength !== null && Number(contentLength) > MAX_UPDATE_BYTES) {
      throw new Error('The update file is larger than the allowed download size.')
    }

    await mkdir(this.downloadsPath, { recursive: true })
    const extension = this.platform === 'win32' ? '.exe' : '.deb'
    const downloadId = randomUUID()
    const destination = join(
      this.downloadsPath,
      `${asset.name.slice(0, -extension.length)}-${downloadId}${extension}`
    )
    const temporary = `${destination}.part`
    let downloadedBytes = 0
    const hash = createHash('sha256')
    const sizeGuard = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        downloadedBytes += chunk.length
        if (downloadedBytes > MAX_UPDATE_BYTES) {
          callback(new Error('The update file is larger than the allowed download size.'))
          return
        }
        hash.update(chunk)
        callback(null, chunk)
      }
    })

    try {
      await pipeline(
        Readable.from(response.body as AsyncIterable<Uint8Array>),
        sizeGuard,
        createWriteStream(temporary, { flags: 'wx' })
      )
      if (downloadedBytes === 0) throw new Error('GitHub returned an empty update file.')
      if (asset.size > 0 && downloadedBytes !== asset.size) {
        throw new Error('The downloaded update size does not match the GitHub release asset.')
      }
      if (expectedDigest !== undefined && hash.digest('hex') !== expectedDigest.toLowerCase()) {
        throw new Error('The downloaded update failed its GitHub SHA-256 check.')
      }
      await rename(temporary, destination)
    } catch (error) {
      await rm(temporary, { force: true })
      throw error
    }

    return destination
  }
}
