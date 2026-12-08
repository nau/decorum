import { describe, expect, it } from 'vitest'
import { iosInstallHint } from '../src/install'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15'
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/137.0.0.0 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36'

describe('install hint for Safari on iPhone and iPad', () => {
  it('shows in Safari that is not open from the home screen', () => {
    expect(iosInstallHint(IPHONE, 5, false)).toBe(true)
    expect(iosInstallHint(IPAD, 5, false)).toBe(true)
  })

  it('does not show in the installed app, on a Mac, in another iOS browser or on Android', () => {
    expect(iosInstallHint(IPHONE, 5, true)).toBe(false)
    expect(iosInstallHint(IPAD, 0, false)).toBe(false)
    expect(iosInstallHint(IPHONE_CHROME, 5, false)).toBe(false)
    expect(iosInstallHint(ANDROID, 5, false)).toBe(false)
  })
})
