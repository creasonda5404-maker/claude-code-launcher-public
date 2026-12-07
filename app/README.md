# Claude Code app (ChatGPT-style window)

A desktop app on top of the Claude Code CLI: sidebar of past chats, tabs, multiple windows,
streaming replies with collapsible tool cards, model + effort pickers. Every chat uses your
Claude **subscription** (API-key variables are removed), runs **as administrator** (via the
shortcut) and in **bypass permissions mode**, like the terminal launcher.

## Install on a PC (Windows, Node.js installed)

```powershell
# from the repo root
Copy-Item .\app "$env:USERPROFILE\ClaudeChat" -Recurse -Force
cd "$env:USERPROFILE\ClaudeChat"
npm install
node node_modules\electron\install.js      # downloads the Electron runtime if npm skipped it
```

Then make a shortcut to
`%USERPROFILE%\ClaudeChat\node_modules\electron\dist\electron.exe` with the argument
`"%USERPROFILE%\ClaudeChat"`, icon `assets\clawd.ico`, and tick
*Advanced > Run as administrator*.

## Using it

| Action | How |
|---|---|
| New tab | `+`, Ctrl+T, or double-click empty tab bar |
| Switch / close tab | click, Ctrl+Tab / Ctrl+Shift+Tab; x, middle-click, Ctrl+W |
| New window | Ctrl+Shift+N, or launch the app again |
| Tab to its own window | drag it out of the window, or right-click > Move tab to new window |
| Move tab to another window | drag it onto that window |
| Combine all windows | right-click a tab > Merge all windows into this window |
| Slash commands | type `/` for a searchable list (arrows, Tab to fill in, Enter to run); `/remote-control`, `/new`, `/window`, `/merge` are handled by the app |
| Message while Claude works | press Enter - it waits and sends when Claude finishes; click **Send now** under it to give it to Claude right away, or **Cancel** |
| Stop Claude | the send button turns into a stop button (■) while Claude works |
| Edit a sent message | hover it > **Edit**, change it, **Save & send** - everything after it is replaced and Claude answers the new version (the original chat stays saved in the sidebar) |
| Quote | highlight any text in the chat - it is attached as a quote to your next message (× removes it) |
| Continue on phone | "Terminal + phone" button (terminal with Remote Control) |
| Show / hide chat list | the &#x2630; button at the top left, or Ctrl+B |

Each tab runs its own Claude process at the same time; closing a tab or window stops the chats in it.

## Self test (off-screen, sends no messages)

```powershell
$env:CLAUDECHAT_SELFTEST="$env:TEMP\cc.png"; $env:CLAUDECHAT_TABTEST='1'
& .\node_modules\electron\dist\electron.exe .
Get-Content "$env:TEMP\cc.png.json"
```
