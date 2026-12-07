# TV Cursor Zoom

Mouse-wheel zoom on TradingView charts goes **toward your cursor**, like zooming into a picture.

- Scroll on the chart = zoom time and price around the cursor. Zooming **out** turns price auto-fit back on.
- Scroll on the price scale (right) = price only. Scroll on the time scale (bottom) = time only.
- Shift / Ctrl + scroll, or a sideways trackpad swipe = TradingView's normal behaviour.
- Alt + R (reset chart) or the "A" button brings auto-scale back.

v1.2 also handles the TradingView Desktop app, where the price scale is a separate box next to the chart.

## Browsers (Chrome, Edge, Brave, Opera, Opera GX)
`extension/` is an unpacked extension. In each browser: extensions page > Developer mode > **Load unpacked** > pick the folder
(`install-desktop.ps1` copies it to `%USERPROFILE%\BrowserExtensions\TV-Cursor-Zoom`). After an update, click the reload button on the extension.

## TradingView Desktop app (Microsoft Store / MSIX)
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-desktop.ps1
```
Needs Node.js. The desktop **TradingView** icon then starts TradingView with a debug port on **127.0.0.1:9339 only**
(through Windows' app activation, because Store apps have no command-line alias) and starts `injector.js`, which adds
`zoom.js` to every tradingview.com page (now and after reloads) and exits when TradingView closes. Log: `%LOCALAPPDATA%\TVCursorZoom\log.txt`.

- If TradingView is already open without zoom, the icon asks before restarting it (polite close, never force-killed).
- **Open TradingView only with that icon** (pin it to the taskbar). Other ways open it without zoom.
- Safety: while the port is open, programs on this PC could control TradingView (logged in to your broker). It is bound to
  127.0.0.1, never opened in the firewall, and the injector only injects `zoom.js` and writes its log.
- Uninstall: `%LOCALAPPDATA%\TVCursorZoom\Uninstall TV Cursor Zoom.lnk` (puts the original shortcut back).
- It uses TradingView's internal chart model, so a TradingView update can break it; the log shows the error.
