// Report the output (monitor) under the mouse pointer to Yakuake.
//
// Yakuake's "At mouse location" screen setting cannot use QCursor::pos() on
// Wayland: the position is stale whenever the pointer is not over one of the
// application's own surfaces. KWin, however, always knows the real pointer
// position, so this script watches workspace.cursorPos and calls the patched
// Yakuake method org.kde.yakuake.setPointerOutput on /yakuake/window.
//
// The pointer output is re-sent periodically because Yakuake may be restarted
// (or D-Bus activated) after this script has started. org.freedesktop.DBus is
// asked first whether Yakuake is running so that a no-op call does not
// D-Bus-activate Yakuake when it is not supposed to run.

const YAKUAKE_BUS = "org.kde.yakuake";
const YAKUAKE_PATH = "/yakuake/window";
const YAKUAKE_IFACE = "org.kde.yakuake";
const RESEND_MS = 1000;

var lastOutputName = "";
var lastSentAt = 0;

function pointerOutput() {
    const pos = workspace.cursorPos;
    const atCursor = workspace.screenAt(pos);
    if (atCursor) {
        return atCursor;
    }
    // Fallback: find the output whose geometry contains the cursor. If the
    // cursor is in a gap (possible with mismatched monitor resolutions), use
    // the nearest output by distance to its rectangle.
    let best = null;
    let bestDist = -1;
    const screens = workspace.screens || [];
    for (const screen of screens) {
        const g = screen.geometry;
        const dx = Math.max(g.x - pos.x, 0, pos.x - (g.x + g.width));
        const dy = Math.max(g.y - pos.y, 0, pos.y - (g.y + g.height));
        const dist = dx * dx + dy * dy;
        if (best === null || dist < bestDist) {
            best = screen;
            bestDist = dist;
        }
    }
    return best || workspace.activeScreen;
}

function sendToYakuake(outputName) {
    callDBus(
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "NameHasOwner",
        YAKUAKE_BUS,
        function (hasOwner) {
            if (!hasOwner) {
                return;
            }
            try {
                callDBus(
                    YAKUAKE_BUS,
                    YAKUAKE_PATH,
                    YAKUAKE_IFACE,
                    "setPointerOutput",
                    outputName,
                    function () {}
                );
            } catch (error) {
                // Yakuake might have exited between the two calls.
            }
        }
    );
}

const cursorTimer = new QTimer();
cursorTimer.interval = 100;
cursorTimer.timeout.connect(function () {
    const output = pointerOutput();
    if (!output || !output.name) {
        return;
    }
    const now = Date.now();
    if (output.name !== lastOutputName || now - lastSentAt >= RESEND_MS) {
        lastOutputName = output.name;
        lastSentAt = now;
        sendToYakuake(output.name);
    }
});
cursorTimer.start();
