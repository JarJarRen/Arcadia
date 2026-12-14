import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { LANGUAGES, t, type Language } from '@shared/i18n'
import type { UpdateInfo } from '@shared/ipc'
import { useLanguage } from '../i18n/LanguageProvider'
import { useDismiss } from '../hooks/useDismiss'

interface Props {
  /** Reopens the configuration screen the first start showed. */
  onOpenSetup: () => void
}

/**
 * The gear menu: configuration, update controls, and language.
 *
 * A popover rather than more controls in the filter row: these actions are
 * occasional, while everything else in the toolbar changes constantly.
 *
 * It was called LanguageMenu while the language was all it held. The
 * configuration screen and update controls now share it too.
 */
export function SettingsMenu({ onOpenSetup }: Props): ReactElement {
  const { language, change } = useLanguage()
  const [open, setOpen] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo>()
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateError, setUpdateError] = useState<string>()
  const root = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])

  useDismiss(open, root, close)

  useEffect(() => {
    let cancelled = false
    const stop = window.arcadia.onUpdateInfoChanged(setUpdateInfo)
    window.arcadia
      .getUpdateInfo()
      .then((info) => {
        if (!cancelled) setUpdateInfo(info)
      })
      .catch((error: unknown) => console.error('Update status could not be read:', error))
    return () => {
      cancelled = true
      stop()
    }
  }, [])

  const checkForUpdates = useCallback(async (): Promise<void> => {
    setUpdateBusy(true)
    setUpdateError(undefined)
    try {
      setUpdateInfo(await window.arcadia.checkForUpdates())
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setUpdateError(t().toolbar.updateCheckFailed(detail))
    } finally {
      setUpdateBusy(false)
    }
  }, [])

  const installUpdate = useCallback(async (): Promise<void> => {
    setUpdateBusy(true)
    setUpdateError(undefined)
    try {
      const result = await window.arcadia.installUpdate()
      if (!result.ok) {
        setUpdateError(t().toolbar.updateInstallFailed(result.error))
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setUpdateError(t().toolbar.updateInstallFailed(detail))
    } finally {
      setUpdateBusy(false)
    }
  }, [])

  const updateStatus = updateBusy
    ? t().toolbar.updateChecking
    : updateInfo?.checked
      ? updateInfo.error
        ? t().toolbar.updateCheckFailed(updateInfo.error)
        : updateInfo.available
          ? t().toolbar.updateAvailable(updateInfo.latestVersion ?? '')
          : t().toolbar.updateCurrent(updateInfo.currentVersion)
      : t().toolbar.updateChecking
  const updateAvailable = updateInfo?.available === true

  return (
    <div className="popover" ref={root}>
      <button
        type="button"
        className="button button--icon"
        aria-label={t().toolbar.settingsLabel}
        title={
          updateAvailable
            ? `${t().toolbar.settingsLabel} — ${t().toolbar.updateAvailable(updateInfo.latestVersion ?? '')}`
            : t().toolbar.settingsLabel
        }
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        ⚙
        {updateAvailable && <span className="settings-update-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div className="popover__panel popover__panel--end" role="menu">
          <button
            type="button"
            role="menuitem"
            className="popover__item"
            onClick={() => {
              onOpenSetup()
              close()
            }}
          >
            {t().setup.title}…
          </button>

          <p className="popover__label" role="status" aria-live="polite">
            {updateStatus}
          </p>
          {updateError && <p role="alert">{updateError}</p>}
          {updateInfo?.available && updateInfo.canDownload && (
            <button
              type="button"
              role="menuitem"
              className="popover__item"
              disabled={updateBusy}
              onClick={() => void installUpdate()}
            >
              {updateBusy ? t().toolbar.updateDownloading : t().toolbar.updateInstall}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="popover__item"
            disabled={updateBusy}
            onClick={() => void checkForUpdates()}
          >
            {t().toolbar.updateCheck}
          </button>

          <p className="popover__label">{t().toolbar.languageLabel}</p>
          {LANGUAGES.map((code: Language) => (
            <button
              key={code}
              type="button"
              role="menuitemradio"
              aria-checked={language === code}
              className={`popover__item${language === code ? ' popover__item--active' : ''}`}
              onClick={() => {
                change(code)
                close()
              }}
            >
              {t().toolbar.language[code]}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
