/**
 * Which "install the app" hint the page shows. No DOM code here.
 *
 * Safari on iPhone and iPad has no install prompt for a web app (no `beforeinstallprompt` event): the diver
 * must use Share → Add to Home Screen, so the page can only tell them. Chrome on Android fires
 * `beforeinstallprompt`; that path is handled in ui.ts and needs no detection.
 */

/**
 * True when the page is in Safari on an iPhone or iPad and is not open from the home screen.
 * - iPadOS Safari says "Macintosh" in the user agent; it is told apart from a Mac by touch points.
 * - Other iOS browsers (Chrome "CriOS", Firefox "FxiOS", Edge "EdgiOS") and in-app browsers (no "Safari/"
 *   token) put Share in other places, so they get no hint.
 */
export function iosInstallHint(userAgent: string, maxTouchPoints: number, standalone: boolean): boolean {
  if (standalone) return false
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  return ios && /Safari\//.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(userAgent)
}
