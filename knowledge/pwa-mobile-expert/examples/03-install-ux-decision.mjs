// Decide which install UI Mise shows, from the platform facts on MDN and web.dev
// (retrieved 2026-12-10):
// - iOS has no beforeinstallprompt -> show "Share -> Add to Home Screen" hint
//   (iOS 16.4+: Safari, Chrome, Edge, Firefox, Orion; iOS <= 16.3: Safari only).
// - Chromium fires beforeinstallprompt -> show our own Install button; prompt() works once.
// - Already standalone (display-mode or navigator.standalone) -> show nothing.
// Run: node knowledge/pwa-mobile-expert/examples/03-install-ux-decision.mjs

export function installUi({ ua, standalone, hasDeferredPrompt, dismissedAt, now = Date.now() }) {
  if (standalone) return { kind: 'none', reason: 'already installed' };
  if (dismissedAt && now - dismissedAt < 14 * 864e5) return { kind: 'none', reason: 'dismissed < 14 days ago' };
  const ios = /iPhone|iPad|iPod/.test(ua);
  if (ios) {
    const m = ua.match(/OS (\d+)_(\d+)/);
    const ver = m ? Number(m[1]) + Number(m[2]) / 100 : 0;
    const isSafari = /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    if (ver < 16.04 && !isSafari) return { kind: 'hint', reason: 'iOS <= 16.3: open in Safari to install', text: 'open-in-safari' };
    return { kind: 'hint', reason: 'iOS has no beforeinstallprompt', text: 'share-add-to-home-screen' };
  }
  if (hasDeferredPrompt) return { kind: 'button', reason: 'beforeinstallprompt saved' };
  return { kind: 'none', reason: 'browser cannot install or criteria not met' };
}

/** Wrap the saved event so prompt() is used at most once, as web.dev requires. */
export function makeInstaller() {
  let deferred = null;
  return {
    onBeforeInstallPrompt(e) { e.preventDefault(); deferred = e; },
    onAppInstalled() { deferred = null; },
    has() { return deferred !== null; },
    async install() {
      if (!deferred) return 'unavailable';
      const e = deferred; deferred = null;          // throw away before awaiting
      e.prompt();
      const { outcome } = await e.userChoice;
      return outcome;                                // 'accepted' | 'dismissed'
    },
  };
}

const UA = {
  iphone17: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphone16_2Chrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/108.0 Mobile/15E148 Safari/604.1',
  pixel: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
};
const cases = [
  [{ ua: UA.iphone17, standalone: false }, 'hint'],
  [{ ua: UA.iphone16_2Chrome, standalone: false }, 'hint'],
  [{ ua: UA.pixel, standalone: false, hasDeferredPrompt: true }, 'button'],
  [{ ua: UA.pixel, standalone: false, hasDeferredPrompt: false }, 'none'],
  [{ ua: UA.iphone17, standalone: true }, 'none'],
  [{ ua: UA.pixel, hasDeferredPrompt: true, dismissedAt: Date.now() - 864e5 }, 'none'],
];
const results = cases.map(([input, want]) => ({ got: installUi(input), want }));
const oldChromeIos = results[1].got.text === 'open-in-safari';

// prompt() once
let prompts = 0, prevented = false;
const fakeEvent = { preventDefault() { prevented = true; }, prompt() { prompts++; }, userChoice: Promise.resolve({ outcome: 'accepted' }) };
const inst = makeInstaller();
inst.onBeforeInstallPrompt(fakeEvent);
const first = await inst.install();
const second = await inst.install();

const pass = results.every((r) => r.got.kind === r.want) && oldChromeIos
  && prevented && prompts === 1 && first === 'accepted' && second === 'unavailable';
console.log(JSON.stringify({ results, first, second, prompts, pass }, null, 2));
if (!pass) process.exit(1);
