param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("install", "uninstall", "inspect", "write")]
  [string]$Action,
  [string]$InstDir = "",
  [string]$ProductName = "GameStudio",
  [string]$AppExe = "GameStudio.exe",
  [string]$AppId = "com.gamestudio.workbench",
  [string]$LegacyDir = "",
  [string]$StartMenuProgramsDir = "",
  [string]$StartMenuRootDir = "",
  [string]$DesktopDir = "",
  [string]$TaskbarPinnedDir = "",
  [string]$InspectPath = "",
  [string]$TargetPath = "",
  [string]$WorkingDir = "",
  [string]$IconPath = "",
  [int]$IconIndex = 0,
  [string]$Description = ""
)

$ErrorActionPreference = "Stop"

$helperCode = @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace GameStudioShortcutTool {
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  internal struct PropertyKey {
    public Guid fmtid;
    public uint pid;
  }

  [StructLayout(LayoutKind.Sequential)]
  internal struct PropVariant {
    public ushort vt;
    public ushort wReserved1;
    public ushort wReserved2;
    public ushort wReserved3;
    public IntPtr pwszVal;
    public IntPtr pad;
  }

  [ComImport]
  [Guid("00021401-0000-0000-C000-000000000046")]
  internal class ShellLinkClass {}

  [ComImport]
  [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  [Guid("000214F9-0000-0000-C000-000000000046")]
  internal interface IShellLinkW {
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int cch, IntPtr data, uint flags);
    void GetIDList(out IntPtr idl);
    void SetIDList(IntPtr idl);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder name, int cch);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder dir, int cch);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string dir);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int cch);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
    void GetHotkey(out ushort key);
    void SetHotkey(ushort key);
    void GetShowCmd(out int showCmd);
    void SetShowCmd(int showCmd);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder iconPath, int cch, out int iconIdx);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string iconPath, int iconIdx);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string relPath, uint reserved);
    void Resolve(IntPtr hwnd, uint flags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
  }

  [ComImport]
  [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
  internal interface IPropertyStore {
    void GetCount(out uint count);
    void GetAt(uint index, out PropertyKey key);
    void GetValue(ref PropertyKey key, out PropVariant value);
    void SetValue(ref PropertyKey key, ref PropVariant value);
    void Commit();
  }

  public sealed class LinkDetails {
    public bool exists { get; set; }
    public string targetPath { get; set; }
    public string workingDirectory { get; set; }
    public string iconPath { get; set; }
    public int iconIndex { get; set; }
    public string description { get; set; }
    public string appUserModelId { get; set; }
  }

  public static class ShortcutApi {
    private const ushort VtLpwstr = 31;
    private const uint SlgpRawPath = 4;
    private const int ShcneDelete = 0x00000004;
    private const int ShcneUpdateItem = 0x00002000;
    private const int ShcneAssocChanged = 0x08000000;
    private const uint ShcnfIdList = 0x0000;
    private const uint ShcnfPathW = 0x0005;

    private static readonly PropertyKey AppIdKey = new PropertyKey {
      fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),
      pid = 5
    };

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PropVariant pv);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern void SHChangeNotify(int eventId, uint flags, string item1, string item2);

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

    public static LinkDetails ReadLink(string lnkPath) {
      var details = new LinkDetails {
        exists = File.Exists(lnkPath),
        targetPath = "",
        workingDirectory = "",
        iconPath = "",
        iconIndex = -1,
        description = "",
        appUserModelId = ""
      };
      if (!details.exists) {
        return details;
      }

      object obj = null;
      try {
        obj = new ShellLinkClass();
        var persist = (IPersistFile)obj;
        persist.Load(lnkPath, 0);

        var link = (IShellLinkW)obj;
        var buf = new StringBuilder(1024);
        link.GetPath(buf, buf.Capacity, IntPtr.Zero, 0);
        if (buf.Length == 0) {
          link.GetPath(buf, buf.Capacity, IntPtr.Zero, SlgpRawPath);
        }
        details.targetPath = buf.ToString();

        buf.Clear();
        link.GetWorkingDirectory(buf, buf.Capacity);
        details.workingDirectory = buf.ToString();

        buf.Clear();
        int idx;
        link.GetIconLocation(buf, buf.Capacity, out idx);
        details.iconPath = buf.ToString();
        details.iconIndex = idx;

        buf.Clear();
        link.GetDescription(buf, buf.Capacity);
        details.description = buf.ToString();

        var store = (IPropertyStore)obj;
        PropertyKey key = AppIdKey;
        PropVariant pv;
        store.GetValue(ref key, out pv);
        try {
          if (pv.vt == VtLpwstr && pv.pwszVal != IntPtr.Zero) {
            details.appUserModelId = Marshal.PtrToStringUni(pv.pwszVal) ?? "";
          }
        } finally {
          PropVariantClear(ref pv);
        }
      } finally {
        if (obj != null && Marshal.IsComObject(obj)) {
          Marshal.FinalReleaseComObject(obj);
        }
      }
      return details;
    }

    public static void WriteLink(
      string lnkPath,
      string targetPath,
      string workingDir,
      string iconPath,
      int iconIndex,
      string description,
      string appId
    ) {
      string parent = Path.GetDirectoryName(lnkPath);
      if (!string.IsNullOrEmpty(parent) && !Directory.Exists(parent)) {
        Directory.CreateDirectory(parent);
      }

      object obj = null;
      try {
        obj = new ShellLinkClass();
        var link = (IShellLinkW)obj;
        link.SetPath(targetPath);
        link.SetWorkingDirectory(workingDir);
        link.SetIconLocation(iconPath, iconIndex);
        link.SetDescription(description);

        if (!string.IsNullOrEmpty(appId)) {
          var store = (IPropertyStore)obj;
          PropertyKey key = AppIdKey;
          var pv = new PropVariant {
            vt = VtLpwstr,
            pwszVal = Marshal.StringToCoTaskMemUni(appId)
          };
          try {
            store.SetValue(ref key, ref pv);
            store.Commit();
          } finally {
            PropVariantClear(ref pv);
          }
        }

        var persist = (IPersistFile)obj;
        persist.Save(lnkPath, true);
        SHChangeNotify(ShcneUpdateItem, ShcnfPathW, lnkPath, null);
      } finally {
        if (obj != null && Marshal.IsComObject(obj)) {
          Marshal.FinalReleaseComObject(obj);
        }
      }
    }

    public static void NotifyDelete(string path) {
      SHChangeNotify(ShcneDelete, ShcnfPathW, path, null);
    }

    public static void NotifyAssocChanged() {
      SHChangeNotify(ShcneAssocChanged, ShcnfIdList, IntPtr.Zero, IntPtr.Zero);
    }
  }
}
'@

if (-not ("GameStudioShortcutTool.ShortcutApi" -as [type])) {
  Add-Type -TypeDefinition $helperCode -Language CSharp
}

function Normalize-DirPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return "" }
  $v = $raw.Trim().Trim('"').Trim()
  while ($v.Length -gt 3 -and ($v.EndsWith("\") -or $v.EndsWith("/"))) {
    $v = $v.Substring(0, $v.Length - 1)
  }
  return $v
}

function Test-PathUnderDir([string]$candidate, [string]$dirPath) {
  if ([string]::IsNullOrWhiteSpace($candidate) -or [string]::IsNullOrWhiteSpace($dirPath)) {
    return $false
  }
  $normCand = Normalize-DirPath $candidate
  $normDir = Normalize-DirPath $dirPath
  if (-not $normDir) { return $false }
  if ($normCand.Equals($normDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    return $true
  }
  $prefix = $normDir + "\"
  return $normCand.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
}

function Test-LegacyOrConflictingLink {
  param(
    [string]$LinkPath,
    $Details,
    [string]$TargetExe,
    [string]$InstDirNorm,
    [string]$DefaultLegacyNorm,
    [string]$CustomLegacyNorm,
    [string]$ExpectedAppId,
    [string]$FlatStartMenuLnk,
    [string]$CanonicalStartMenuLnk,
    [bool]$IsStartMenu,
    [bool]$IncludeTargetMatch
  )
  if (-not $Details -or -not $Details.exists) { return $false }
  $target = [string]$Details.targetPath
  $linkAppId = [string]$Details.appUserModelId

  if ($FlatStartMenuLnk -and $LinkPath.Equals($FlatStartMenuLnk, [System.StringComparison]::OrdinalIgnoreCase)) {
    return $true
  }

  $targetFileName = ""
  if ($target) {
    try { $targetFileName = [System.IO.Path]::GetFileName($target) } catch { $targetFileName = "" }
  }
  if ($targetFileName -ieq "gamestudio-desktop.exe") {
    return $true
  }
  if ($DefaultLegacyNorm -and -not $DefaultLegacyNorm.Equals($InstDirNorm, [System.StringComparison]::OrdinalIgnoreCase)) {
    if (Test-PathUnderDir $target $DefaultLegacyNorm) { return $true }
  }
  if ($CustomLegacyNorm -and -not $CustomLegacyNorm.Equals($InstDirNorm, [System.StringComparison]::OrdinalIgnoreCase)) {
    if (Test-PathUnderDir $target $CustomLegacyNorm) { return $true }
  }
  if ($ExpectedAppId -and $linkAppId.Equals($ExpectedAppId, [System.StringComparison]::OrdinalIgnoreCase)) {
    if (-not $TargetExe -or -not $target.Equals($TargetExe, [System.StringComparison]::OrdinalIgnoreCase)) {
      return $true
    }
  }
  if ($TargetExe -and $target.Equals($TargetExe, [System.StringComparison]::OrdinalIgnoreCase)) {
    if ($IncludeTargetMatch) { return $true }
    if ($IsStartMenu -and $CanonicalStartMenuLnk -and -not $LinkPath.Equals($CanonicalStartMenuLnk, [System.StringComparison]::OrdinalIgnoreCase)) {
      return $true
    }
  }
  return $false
}

if ($Action -eq "inspect") {
  $details = [GameStudioShortcutTool.ShortcutApi]::ReadLink($InspectPath)
  $json = $details | ConvertTo-Json -Compress
  [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json))
  exit 0
}

if ($Action -eq "write") {
  if (-not $InspectPath -or -not $TargetPath) {
    throw "Action 'write' requires -InspectPath and -TargetPath"
  }
  $resolvedWorkDir = if ($WorkingDir) { $WorkingDir } else { Split-Path -Parent $TargetPath }
  $resolvedIcon = if ($IconPath) { $IconPath } else { $TargetPath }
  [GameStudioShortcutTool.ShortcutApi]::WriteLink($InspectPath, $TargetPath, $resolvedWorkDir, $resolvedIcon, $IconIndex, $Description, $AppId)
  exit 0
}

$instNorm = Normalize-DirPath $InstDir
$legacyNorm = Normalize-DirPath $LegacyDir
$defaultLegacyNorm = if ($env:LOCALAPPDATA) { Normalize-DirPath (Join-Path $env:LOCALAPPDATA $ProductName) } else { "" }
$targetExe = if ($instNorm) { Join-Path $instNorm $AppExe } else { "" }

if (-not $StartMenuProgramsDir -and $env:APPDATA) {
  $StartMenuProgramsDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
}
if (-not $StartMenuRootDir -and $env:APPDATA) {
  $StartMenuRootDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu"
}
if (-not $DesktopDir) {
  try { $DesktopDir = [Environment]::GetFolderPath("Desktop") } catch { $DesktopDir = "" }
  if (-not $DesktopDir -and $env:USERPROFILE) {
    $DesktopDir = Join-Path $env:USERPROFILE "Desktop"
  }
}
if (-not $TaskbarPinnedDir -and $env:APPDATA) {
  $TaskbarPinnedDir = Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
}

$flatStartMenuLnk = if ($StartMenuProgramsDir) { Join-Path $StartMenuProgramsDir "$ProductName.lnk" } else { "" }
$productProgramsDir = if ($StartMenuProgramsDir) { Join-Path $StartMenuProgramsDir $ProductName } else { "" }
$canonicalStartMenuLnk = if ($productProgramsDir) { Join-Path $productProgramsDir "$ProductName.lnk" } else { "" }
$canonicalDesktopLnk = if ($DesktopDir) { Join-Path $DesktopDir "$ProductName.lnk" } else { "" }

$scanEntries = @()
if ($StartMenuProgramsDir -and (Test-Path -LiteralPath $StartMenuProgramsDir)) {
  Get-ChildItem -LiteralPath $StartMenuProgramsDir -Filter "*.lnk" -File -ErrorAction SilentlyContinue | ForEach-Object {
    $scanEntries += @{ path = $_.FullName; isStartMenu = $true }
  }
}
if ($productProgramsDir -and (Test-Path -LiteralPath $productProgramsDir)) {
  Get-ChildItem -LiteralPath $productProgramsDir -Filter "*.lnk" -File -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    $scanEntries += @{ path = $_.FullName; isStartMenu = $true }
  }
}
if ($StartMenuRootDir -and (Test-Path -LiteralPath $StartMenuRootDir)) {
  Get-ChildItem -LiteralPath $StartMenuRootDir -Filter "*.lnk" -File -ErrorAction SilentlyContinue | ForEach-Object {
    $scanEntries += @{ path = $_.FullName; isStartMenu = $true }
  }
}
if ($DesktopDir -and (Test-Path -LiteralPath $DesktopDir)) {
  Get-ChildItem -LiteralPath $DesktopDir -Filter "*.lnk" -File -ErrorAction SilentlyContinue | ForEach-Object {
    $scanEntries += @{ path = $_.FullName; isStartMenu = $false }
  }
}

$seenPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($entry in $scanEntries) {
  $p = [string]$entry.path
  if (-not $seenPaths.Add($p)) { continue }
  try {
    $d = [GameStudioShortcutTool.ShortcutApi]::ReadLink($p)
    $isUninstall = ($Action -eq "uninstall")
    $shouldDelete = Test-LegacyOrConflictingLink `
      -LinkPath $p `
      -Details $d `
      -TargetExe $targetExe `
      -InstDirNorm $instNorm `
      -DefaultLegacyNorm $defaultLegacyNorm `
      -CustomLegacyNorm $legacyNorm `
      -ExpectedAppId $AppId `
      -FlatStartMenuLnk $flatStartMenuLnk `
      -CanonicalStartMenuLnk $canonicalStartMenuLnk `
      -IsStartMenu ([bool]$entry.isStartMenu) `
      -IncludeTargetMatch $isUninstall
    if ($shouldDelete) {
      Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue
      [GameStudioShortcutTool.ShortcutApi]::NotifyDelete($p)
    }
  } catch {
    # Skip unreadable third-party shortcuts safely
  }
}

if ($Action -eq "install") {
  if (-not $targetExe -or -not (Test-Path -LiteralPath $targetExe)) {
    throw "Target executable missing: $targetExe"
  }

  if ($TaskbarPinnedDir -and (Test-Path -LiteralPath $TaskbarPinnedDir)) {
    Get-ChildItem -LiteralPath $TaskbarPinnedDir -Filter "*.lnk" -File -ErrorAction SilentlyContinue | ForEach-Object {
      $pinPath = $_.FullName
      try {
        $d = [GameStudioShortcutTool.ShortcutApi]::ReadLink($pinPath)
        $matchesPin = Test-LegacyOrConflictingLink `
          -LinkPath $pinPath `
          -Details $d `
          -TargetExe $targetExe `
          -InstDirNorm $instNorm `
          -DefaultLegacyNorm $defaultLegacyNorm `
          -CustomLegacyNorm $legacyNorm `
          -ExpectedAppId $AppId `
          -FlatStartMenuLnk "" `
          -CanonicalStartMenuLnk "" `
          -IsStartMenu $false `
          -IncludeTargetMatch $true
        if ($matchesPin) {
          [GameStudioShortcutTool.ShortcutApi]::WriteLink($pinPath, $targetExe, $instNorm, $targetExe, 0, $ProductName, $AppId)
        }
      } catch {
        # Skip unreadable pinned shortcut
      }
    }
  }

  if ($canonicalStartMenuLnk) {
    if (Test-Path -LiteralPath $canonicalStartMenuLnk) {
      Remove-Item -LiteralPath $canonicalStartMenuLnk -Force -ErrorAction SilentlyContinue
    }
    [GameStudioShortcutTool.ShortcutApi]::WriteLink($canonicalStartMenuLnk, $targetExe, $instNorm, $targetExe, 0, $ProductName, $AppId)
  }
  if ($canonicalDesktopLnk) {
    if (Test-Path -LiteralPath $canonicalDesktopLnk) {
      Remove-Item -LiteralPath $canonicalDesktopLnk -Force -ErrorAction SilentlyContinue
    }
    [GameStudioShortcutTool.ShortcutApi]::WriteLink($canonicalDesktopLnk, $targetExe, $instNorm, $targetExe, 0, $ProductName, $AppId)
  }
} else {
  foreach ($fixed in @($canonicalStartMenuLnk, $flatStartMenuLnk, $canonicalDesktopLnk)) {
    if ($fixed -and (Test-Path -LiteralPath $fixed)) {
      Remove-Item -LiteralPath $fixed -Force -ErrorAction SilentlyContinue
      [GameStudioShortcutTool.ShortcutApi]::NotifyDelete($fixed)
    }
  }
  if ($productProgramsDir -and (Test-Path -LiteralPath $productProgramsDir)) {
    $left = Get-ChildItem -LiteralPath $productProgramsDir -Force -ErrorAction SilentlyContinue
    if (-not $left) {
      Remove-Item -LiteralPath $productProgramsDir -Force -ErrorAction SilentlyContinue
    }
  }
}

[GameStudioShortcutTool.ShortcutApi]::NotifyAssocChanged()
