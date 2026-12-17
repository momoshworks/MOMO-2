#![windows_subsystem = "windows"]

use std::fs;
use std::io::{self, Cursor};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;
use zip::ZipArchive;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const PAYLOAD: &[u8] = include_bytes!("../payload.zip");
const VERSION: &str = "2.1.3";

fn hidden_ps(script: &str) -> io::Result<std::process::Output> {
    Command::new("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
}

fn find_running_momo2_dir() -> Option<PathBuf> {
    let out = hidden_ps(
        "(Get-CimInstance Win32_Process -Filter \"name='momo2.exe'\" | Select-Object -First 1 -ExpandProperty ExecutablePath)",
    )
    .ok()?;
    let path_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if path_str.is_empty() {
        return None;
    }
    Path::new(&path_str).parent().map(|p| p.to_path_buf())
}

fn stop_running_momo2() {
    let _ = Command::new("taskkill")
        .args(["/F", "/IM", "momo2.exe"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    for _ in 0..15 {
        let check = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq momo2.exe", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        if let Ok(o) = check {
            let txt = String::from_utf8_lossy(&o.stdout);
            if !txt.to_ascii_lowercase().contains("momo2.exe") {
                break;
            }
        }
        thread::sleep(Duration::from_millis(200));
    }
    thread::sleep(Duration::from_millis(300));
}

fn extract_payload_to(target_dir: &Path, only_runtime: bool) -> io::Result<()> {
    fs::create_dir_all(target_dir)?;
    let mut archive = ZipArchive::new(Cursor::new(PAYLOAD))
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;

    for i in 0..archive.len() {
        let mut file = archive
            .by_index(i)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        let Some(name) = file.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        if only_runtime {
            let fname = name
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if fname != "momo2.exe" && fname != "webview2loader.dll" {
                continue;
            }
        }
        let out_path = target_dir.join(&name);
        if file.is_dir() {
            fs::create_dir_all(&out_path)?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
            }
            // Retry briefly in case AV or Windows holds a short lock after taskkill
            for attempt in 0..6 {
                match fs::File::create(&out_path) {
                    Ok(mut out_file) => {
                        io::copy(&mut file, &mut out_file)?;
                        break;
                    }
                    Err(e) if attempt < 5 => {
                        let _ = e;
                        thread::sleep(Duration::from_millis(250));
                    }
                    Err(e) => return Err(e),
                }
            }
        }
    }
    Ok(())
}

fn create_shortcuts_and_uninstall(install_dir: &Path) {
    let uninstall_bat = install_dir.join("uninstall.bat");
    let bat_content = r#"@echo off
title Uninstall MOMO 2
echo Uninstalling MOMO 2...
taskkill /F /IM momo2.exe >nul 2>&1
timeout /t 1 /nobreak >nul
del "%USERPROFILE%\Desktop\MOMO 2.lnk" >nul 2>&1
rmdir /S /Q "%APPDATA%\Microsoft\Windows\Start Menu\Programs\MOMO 2" >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MOMO2" /f >nul 2>&1
echo Removing application files...
start /b "" cmd /c "timeout /t 2 /nobreak >nul & rmdir /S /Q \"%LOCALAPPDATA%\MOMO2\""
echo MOMO 2 has been uninstalled.
"#;
    let _ = fs::write(&uninstall_bat, bat_content);

    let dir_str = install_dir.to_string_lossy().replace('\'', "''");
    let ps = format!(
        r#"$installDir = '{dir_str}'
$exePath = Join-Path $installDir 'momo2.exe'
$iconPath = Join-Path $installDir 'icon.ico'
$wsh = New-Object -ComObject WScript.Shell
$desktop = $wsh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'MOMO 2.lnk'))
$desktop.TargetPath = $exePath
$desktop.WorkingDirectory = $installDir
$desktop.IconLocation = $iconPath
$desktop.Description = 'MOMO 2 Local & Cloud AI Workspace'
$desktop.Save()

$startDir = Join-Path ([Environment]::GetFolderPath('Programs')) 'MOMO 2'
New-Item -ItemType Directory -Force -Path $startDir | Out-Null
$start = $wsh.CreateShortcut((Join-Path $startDir 'MOMO 2.lnk'))
$start.TargetPath = $exePath
$start.WorkingDirectory = $installDir
$start.IconLocation = $iconPath
$start.Save()

$un = $wsh.CreateShortcut((Join-Path $startDir 'Uninstall MOMO 2.lnk'))
$un.TargetPath = Join-Path $installDir 'uninstall.bat'
$un.WorkingDirectory = $installDir
$un.Save()

$regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MOMO2'
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'MOMO 2'
Set-ItemProperty -Path $regPath -Name 'DisplayVersion' -Value '{VERSION}'
Set-ItemProperty -Path $regPath -Name 'Publisher' -Value 'momoshworks'
Set-ItemProperty -Path $regPath -Name 'InstallLocation' -Value $installDir
Set-ItemProperty -Path $regPath -Name 'DisplayIcon' -Value $iconPath
Set-ItemProperty -Path $regPath -Name 'UninstallString' -Value "`"$(Join-Path $installDir 'uninstall.bat')`""
Set-ItemProperty -Path $regPath -Name 'NoModify' -Value 1 -Type DWord
Set-ItemProperty -Path $regPath -Name 'NoRepair' -Value 1 -Type DWord
"#
    );
    let _ = hidden_ps(&ps);
}

fn main() {
    let mut update_dir_arg: Option<PathBuf> = None;
    let args: Vec<String> = std::env::args().collect();
    for i in 0..args.len() {
        if args[i] == "--update-dir" {
            if let Some(val) = args.get(i + 1) {
                update_dir_arg = Some(PathBuf::from(val));
            }
        }
    }

    let running_dir = update_dir_arg.or_else(find_running_momo2_dir);
    stop_running_momo2();

    let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| "C:\\Users\\Public".into());
    let install_dir = PathBuf::from(local_app_data).join("MOMO2");
    let _ = fs::create_dir_all(install_dir.join("models"));
    let _ = extract_payload_to(&install_dir, false);
    create_shortcuts_and_uninstall(&install_dir);

    let mut launch_dir = install_dir.clone();
    if let Some(ref extra_dir) = running_dir {
        if extra_dir.exists() && extra_dir != &install_dir {
            if extract_payload_to(extra_dir, true).is_ok() {
                launch_dir = extra_dir.clone();
            }
        }
    }

    let exe_to_launch = launch_dir.join("momo2.exe");
    let _ = Command::new(&exe_to_launch)
        .current_dir(&launch_dir)
        .spawn();
}
