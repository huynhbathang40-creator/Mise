# Installability and the web app manifest

Notes for the PWA/mobile expert. Retrieved 2026-12-10.

Sources:
- MDN, "Making PWAs installable": https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
- MDN, "Web application manifest": https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest (page modified 2025-08-08)
- web.dev, "How to provide your own in-app install experience" (Pete LePage): https://web.dev/articles/customize-install

## Minimum to be installable (Chromium: Chrome, Edge, Samsung Internet)

The manifest must have:
- `name` or `short_name`
- `icons` with a **192px and a 512px** icon
- `start_url`
- `display` and/or `display_override`
- `prefer_related_applications` absent or `false`

It must be served over **https**, or from `localhost` / `127.0.0.1` (any port).
`file://` is not enough, even though it counts as a secure context.

Link it from **every page**: `<link rel="manifest" href="manifest.webmanifest">`.
The right media type is `application/manifest+json`; browsers also accept `.json`
served as `application/json`. If fetching it needs credentials, add
`crossorigin="use-credentials"` (not needed for Mise).

A service worker is **not** required to be installable (MDN note), but Mise needs one
for offline use.

## Splash screen

Generated from `name`, `background_color` and `icons`.

## Platform support (MDN)

| Platform | What happens |
|---|---|
| Android, Chrome with Google Mobile Services; Samsung Internet on Samsung | Installs a real **WebAPK**: launcher, app switcher, system settings |
| Android, Firefox/Edge/Opera, or Chrome without GMS | A browser-badged home-screen shortcut |
| iOS 16.3 and earlier | Install only from Safari |
| iOS 16.4 and later | **Share menu → Add to Home Screen** in Safari, Chrome, Edge, Firefox, Orion |
| macOS Safari 17+ | File → Add to Dock (works with or without a manifest) |
| Firefox desktop | No manifest-based install |

**iOS has no `beforeinstallprompt`.** MDN: triggering the install prompt "is not supported
on iOS". Mise must show its own "Share → Add to Home Screen" hint there.

`description` and `screenshots` in the manifest are shown in the install prompt
**on Android only**.

## Custom install button (web.dev)

1. Listen for `beforeinstallprompt`, call `e.preventDefault()` (stops the mini-infobar), and
   save the event.
2. Show your own Install button.
3. On click, call `deferredPrompt.prompt()` and then `await deferredPrompt.userChoice` (`{outcome}`).
4. **`prompt()` can be called only once** per event. Throw the event away afterwards; wait
   for the next `beforeinstallprompt`.
5. Listen for `appinstalled`: it fires whichever way the app was installed (the address bar
   too). Hide the promotion there.

## Detecting how the app was launched (web.dev)

```js
function getPWADisplayMode() {
  if (document.referrer.startsWith('android-app://')) return 'twa';
  if (window.matchMedia('(display-mode: browser)').matches) return 'browser';
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) return 'standalone';
  if (window.matchMedia('(display-mode: minimal-ui)').matches) return 'minimal-ui';
  if (window.matchMedia('(display-mode: fullscreen)').matches) return 'fullscreen';
  if (window.matchMedia('(display-mode: window-controls-overlay)').matches) return 'window-controls-overlay';
  return 'unknown';
}
```

`navigator.standalone` is the iOS Safari check. CSS: `@media (display-mode: standalone) {...}`.

## Manifest members MDN documents

`background_color, categories, description, display, display_override, file_handlers, icons,
id, launch_handler, name, orientation, prefer_related_applications, protocol_handlers,
related_applications, scope, scope_extensions, screenshots, serviceworker, share_target,
short_name, shortcuts, start_url, theme_color`. MDN notes that `dir`, `lang` and
`iarc_rating_id` are **not implemented**.

## What this means for Mise

- Set `id: "/"`, `start_url: "/"`, `scope: "/"` and `display: "standalone"`.
- Provide 192 and 512 icons plus a `purpose: "maskable"` 512 icon.
- Add `description` and `screenshots`; they only help on Android.
- `/agents` is in the same scope. The install promotion appears only on the public app pages.
- Install UX: on Android use the button flow; on iOS show the Share-sheet hint; when
  already standalone, show nothing.
- See `examples/01` (manifest checker) and `examples/03` (install UX decision).
