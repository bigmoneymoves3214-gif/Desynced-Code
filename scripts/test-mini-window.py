"""Exercise the installed Mini window using the isolated Windows smoke-test profile."""
import ctypes
from ctypes import wintypes
import sys
import time

pid = int(sys.argv[1])
ui = ctypes.windll.user32
visitor = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
ui.IsWindowVisible.argtypes = [wintypes.HWND]
ui.IsIconic.argtypes = [wintypes.HWND]
ui.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
ui.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
ui.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
windows = {}

@visitor
def visit(hwnd, _):
    owner = wintypes.DWORD()
    ui.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
    if owner.value == pid and ui.IsWindowVisible(hwnd):
        name = ctypes.create_unicode_buffer(256)
        ui.GetWindowTextW(hwnd, name, len(name))
        if name.value.startswith("Desynced"):
            windows[name.value] = hwnd
    return True

deadline = time.monotonic() + 30
while time.monotonic() < deadline:
    ui.EnumWindows(visit, 0)
    if "Desynced Mini" in windows and any(k != "Desynced Mini" for k in windows):
        break
    time.sleep(0.25)
else:
    raise RuntimeError(f"Expected main and Mini windows, saw {list(windows)}")
main = next(hwnd for title, hwnd in windows.items() if title != "Desynced Mini")
ui.ShowWindow(main, 6)
time.sleep(0.4)
assert ui.IsIconic(main) and ui.IsWindowVisible(windows["Desynced Mini"]) and not ui.IsIconic(windows["Desynced Mini"])
ui.ShowWindow(main, 9)
print("Mini stayed visible while the installed main window was minimized.")
