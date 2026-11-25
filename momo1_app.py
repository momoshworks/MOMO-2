import os
import sys
import time
import subprocess
import urllib.request
from pathlib import Path
import webview

# Enable High DPI awareness on Windows
if sys.platform == "win32":
    try:
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass

# Determine correct Project Root Directory whether running as script or compiled .exe
if getattr(sys, "frozen", False):
    EXE_DIR = Path(sys.executable).parent.resolve()
else:
    EXE_DIR = Path(__file__).parent.resolve()

CANDIDATE_DIRS = [
    EXE_DIR,
    Path(r"D:\AntiyGravity\projects\MOMO1-Rust-React"),
    EXE_DIR.parent
]

BASE_DIR = next((d for d in CANDIDATE_DIRS if (d / "core" / "standalone_engine.py").exists()), EXE_DIR)
ENGINE_SCRIPT = BASE_DIR / "core" / "standalone_engine.py"
ICON_PATH = BASE_DIR / "icon.ico"

def is_server_ready(url="http://127.0.0.1:11435/api/status", timeout=1):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "MOMO1-NativeApp"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False

def ensure_backend_running():
    if is_server_ready():
        return None

    # Find python or pythonw executable
    python_candidates = [
        sys.executable if not getattr(sys, "frozen", False) else None,
        r"C:\Users\momos\AppData\Local\Programs\Python\Python312\pythonw.exe",
        r"C:\Users\momos\AppData\Local\Programs\Python\Python312\python.exe",
        "pythonw",
        "python"
    ]
    exe_to_use = next((p for p in python_candidates if p and os.path.exists(p)), "pythonw")

    flags = 0
    if sys.platform == "win32":
        flags = subprocess.CREATE_NO_WINDOW

    server_process = subprocess.Popen(
        [exe_to_use, str(ENGINE_SCRIPT)],
        cwd=str(BASE_DIR),
        creationflags=flags,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL
    )

    # Poll until ready (up to 25 seconds)
    for _ in range(50):
        if is_server_ready():
            break
        time.sleep(0.3)

    return server_process

def main():
    server_proc = ensure_backend_running()

    # Create native desktop application window
    window = webview.create_window(
        title="MOMO 1",
        url="http://127.0.0.1:11435",
        width=1240,
        height=860,
        min_size=(900, 620),
        background_color="#111113",
        text_select=True,
        zoomable=True
    )

    try:
        # Launch native desktop application loop (native Win32/WPF window)
        webview.start(debug=False)
    finally:
        if server_proc:
            try:
                server_proc.terminate()
            except Exception:
                pass

if __name__ == "__main__":
    main()
