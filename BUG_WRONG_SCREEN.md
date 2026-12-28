# Bug: Yakuake opens on the wrong screen (not under the mouse pointer)

## Symptom

With multiple monitors and Yakuake's **Screen** setting left at **At mouse
location** (`Screen=0`), pressing F12 can open Yakuake on the monitor that
contains the currently focused window instead of the monitor under the mouse
pointer. This is most noticeable when the pointer is on one monitor while the
active window is on another, and on multi-monitor setups with mixed scaling.

## Root causes

1. **Wrong output source in `MainWindow::getScreen()`**

   When `Screen` is `0` or invalid, Yakuake asks KWin for `activeOutputName`:

   ```
   org.kde.KWin /KWin -> activeOutputName
   ```

   That is the output containing the **active window**, not the output under
   the mouse pointer. As long as that D-Bus call succeeds, `getScreen()` never
   reaches its `QGuiApplication::screenAt(QCursor::pos())` fallback, so
   "At mouse location" behaves like "on the active window's screen".

2. **Qt cannot reliably query the global pointer position**

   Using `QCursor::pos()` directly is not a portable fix on KDE Plasma
   Wayland. Qt only knows the pointer position while it is over one of the
   application's own surfaces, so the value is stale elsewhere. Under
   XWayland the X11 pointer position can also be stale while the pointer is
   over a native Wayland surface. KWin itself always has the real pointer
   position in its scripting API as `workspace.cursorPos`.

3. **Incorrect geometry with fractional scaling**

   `MainWindow::getScreenGeometry()` divided the top-left of
   `QScreen::geometry()` by the screen's `devicePixelRatio()`. On scaled and
   mixed-DPI outputs the `QScreen` geometry is already in the coordinate space
   expected by Qt, so this shifted the window and produced wrong sizes on the
   secondary/primary monitors.

4. **Stale work area on the first toggle after moving monitors**

   On Wayland, Yakuake asynchronously asks plasmashell for
   `availableScreenRect` and immediately toggles the window. The first F12
   press after moving the pointer to another monitor could therefore use the
   previous monitor's work area before the D-Bus reply arrived.

## Fix

### 1. Patched Yakuake (`app/mainwindow.cpp`, `app/mainwindow.h`)

- Add a scriptable D-Bus slot:

  ```cpp
  Q_SCRIPTABLE void setPointerOutput(const QString &name);
  ```

  exposed on `org.kde.yakuake /yakuake/window`. It stores the output name
  reported by KWin.

- In `MainWindow::getScreen()`, when the screen setting is `Screen=0` or
  invalid, prefer the output name received through `setPointerOutput()`. If no
  report has arrived yet, fall back to `QCursor::pos()` on X11 and finally to
  the existing `activeOutputName` logic.

- In `MainWindow::getScreenGeometry()`, return `screen->geometry()` without
  dividing the origin by `devicePixelRatio()`.

- In `MainWindow::toggleWindowState()`, query plasmashell's
  `availableScreenRect` synchronously before toggling so the first open after a
  monitor change uses the correct work area.

### 2. KWin helper script (`support/yakuake-pointer-screen/`)

KWin knows the real pointer position. The helper script
`yakuake-pointer-screen` runs inside KWin and:

- reads `workspace.cursorPos` and resolves it with `workspace.screenAt(pos)`
  (with a nearest-screen fallback for gaps between mismatched monitor
  rectangles);
- sends the output name to Yakuake via D-Bus:
  `org.kde.yakuake /yakuake/window org.kde.yakuake.setPointerOutput <name>`;
- checks `NameHasOwner` for `org.kde.yakuake` first so it does not
  D-Bus-activate Yakuake when it is not running;
- re-sends the current output once per second so a restarted Yakuake learns
  the current pointer location.

The script does **not** move windows itself; it only reports the pointer output
to the patched Yakuake.

## Installation / setup

1. Build and run the patched Yakuake from this branch:

   ```bash
   cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
   cmake --build build -j"$(nproc)"
   ```

   Run `build/bin/yakuake` (or install it) and restart any running Yakuake
   instance.

2. Install and enable the KWin script:

   ```bash
   mkdir -p ~/.local/share/kwin/scripts
   ln -sfn "$PWD/support/yakuake-pointer-screen" \
           ~/.local/share/kwin/scripts/yakuake-pointer-screen
   kwriteconfig6 --file kwinrc --group Plugins \
                 --key yakuake-pointer-screenEnabled true
   qdbus6 org.kde.KWin /KWin reconfigure
   ```

3. Make sure Yakuake's screen setting is **At mouse location** (`Screen=0` or
   no explicit `[Window] Screen=` entry in `~/.config/yakuakerc`), and restart
   Yakuake if it was already running.

4. Verify: move the mouse pointer to one monitor while another window on a
   different monitor is focused, press F12, and confirm Yakuake opens on the
   monitor under the pointer. Repeat with the pointer on the other monitor.

To remove the helper script again:

```bash
rm -f ~/.local/share/kwin/scripts/yakuake-pointer-screen
kwriteconfig6 --file kwinrc --group Plugins \
              --key yakuake-pointer-screenEnabled --delete
qdbus6 org.kde.KWin /KWin reconfigure
```
