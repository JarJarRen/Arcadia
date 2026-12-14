import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Harness, IpcHandlers } from './ipc-context'

const { appQuit, openPath, handlers } = vi.hoisted(() => ({
  appQuit: vi.fn(),
  openPath: vi.fn(async () => ''),
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
}))

vi.mock('electron', () => ({
  app: { quit: appQuit },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) =>
      handlers.set(channel, handler)
  },
  shell: {
    openPath,
    showItemInFolder: () => undefined,
    readShortcutLink: () => ({ target: '', args: '' })
  },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  screen: { dipToScreenRect: () => ({ x: 0, y: 0, width: 0, height: 0 }) }
}))

const { registerIpcHandlers } = await import('@main/ipc')
const { makeHarness } = await import('./ipc-context')
const { IPC } = await import('@shared/ipc')

describe('update IPC', () => {
  let harness: Harness
  let invoke: (channel: string, ...args: unknown[]) => Promise<unknown>

  beforeEach(() => {
    handlers.clear()
    appQuit.mockClear()
    openPath.mockReset().mockResolvedValue('')
    harness = makeHarness({
      updates: {
        getState: () => ({
          currentVersion: '0.1.11',
          available: true,
          canDownload: true,
          checked: true,
          latestVersion: '0.1.12'
        }),
        check: async () => ({
          currentVersion: '0.1.11',
          available: true,
          canDownload: true,
          checked: true,
          latestVersion: '0.1.12'
        }),
        download: async () => 'C:\\Downloads\\Arcadia-Update-0.1.12.exe'
      }
    })
    registerIpcHandlers(harness.context)
    invoke = async (channel, ...args) => handlers.get(channel)!({}, ...args)
  })

  it('returns update info and announces a manual check result', async () => {
    await expect(invoke(IPC.updatesGetState)).resolves.toMatchObject({
      latestVersion: '0.1.12',
      available: true
    })

    await invoke(IPC.updatesCheck)
    expect(harness.sent).toContain(IPC.updatesChanged)
  })

  it('opens the downloaded platform installer and exits the app', async () => {
    await expect(invoke(IPC.updatesInstall)).resolves.toEqual({ ok: true })

    expect(openPath).toHaveBeenCalledWith('C:\\Downloads\\Arcadia-Update-0.1.12.exe')
    expect(appQuit).toHaveBeenCalledOnce()
  })

  it('reports installer launch failures without quitting', async () => {
    openPath.mockResolvedValue('No application is associated with this file.')

    await expect(invoke(IPC.updatesInstall)).resolves.toEqual({
      ok: false,
      error: 'No application is associated with this file.'
    })
    expect(appQuit).not.toHaveBeenCalled()
  })
})
