import os
import sys
import subprocess
from pathlib import Path

BASE_DIR = Path(__file__).parent.resolve()
EXE_PATH = BASE_DIR / "MOMO 1.exe"
APP_SCRIPT = BASE_DIR / "momo1_app.py"

def main():
    if EXE_PATH.exists():
        subprocess.Popen([str(EXE_PATH)], cwd=str(BASE_DIR))
    else:
        python_bin = sys.executable
        pythonw_bin = python_bin.lower().replace("python.exe", "pythonw.exe")
        exe_to_use = pythonw_bin if os.path.exists(pythonw_bin) else python_bin
        subprocess.Popen([exe_to_use, str(APP_SCRIPT)], cwd=str(BASE_DIR))

if __name__ == "__main__":
    main()
