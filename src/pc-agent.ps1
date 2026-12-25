# RoomDeck PC helper. Reads one command per line from stdin and answers with "<id><TAB>OK" or "<id><TAB>ERR<TAB>message".
# It uses the Windows SendInput API for the mouse and keyboard, so it works without installing another app.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public static class RoomDeckInput
{
    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Explicit, Size = 40)]
    public struct INPUT64 { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MOUSEINPUT mi; [FieldOffset(8)] public KEYBDINPUT ki; }

    [StructLayout(LayoutKind.Explicit, Size = 28)]
    public struct INPUT32 { [FieldOffset(0)] public uint type; [FieldOffset(4)] public MOUSEINPUT mi; [FieldOffset(4)] public KEYBDINPUT ki; }

    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT64[] pInputs, int cbSize);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT32[] pInputs, int cbSize);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("powrprof.dll", SetLastError = true)] static extern bool SetSuspendState(bool hibernate, bool forceCritical, bool disableWakeEvent);
    [DllImport("user32.dll")] static extern bool LockWorkStation();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder text, int count);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);

    [StructLayout(LayoutKind.Sequential)]
    public struct CARETRECT { public int left; public int top; public int right; public int bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct GUITHREADINFO
    {
        public int cbSize; public uint flags;
        public IntPtr hwndActive; public IntPtr hwndFocus; public IntPtr hwndCapture;
        public IntPtr hwndMenuOwner; public IntPtr hwndMoveSize; public IntPtr hwndCaret;
        public CARETRECT rcCaret;
    }

    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint idThread, ref GUITHREADINFO pgui);

    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_MOVE = 0x0001;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    const uint MOUSEEVENTF_WHEEL = 0x0800;
    const uint MOUSEEVENTF_HWHEEL = 0x01000;
    const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const uint KEYEVENTF_UNICODE = 0x0004;
    const uint KEYEVENTF_SCANCODE = 0x0008;

    static void SendMouseRaw(int dx, int dy, int data, uint flags)
    {
        if (IntPtr.Size == 8)
        {
            var a = new INPUT64[1];
            a[0].type = INPUT_MOUSE;
            a[0].mi.dx = dx; a[0].mi.dy = dy; a[0].mi.mouseData = unchecked((uint)data); a[0].mi.dwFlags = flags;
            SendInput(1, a, Marshal.SizeOf(typeof(INPUT64)));
        }
        else
        {
            var a = new INPUT32[1];
            a[0].type = INPUT_MOUSE;
            a[0].mi.dx = dx; a[0].mi.dy = dy; a[0].mi.mouseData = unchecked((uint)data); a[0].mi.dwFlags = flags;
            SendInput(1, a, Marshal.SizeOf(typeof(INPUT32)));
        }
    }

    static bool IsExtended(int vk)
    {
        return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || (vk >= 0x90 && vk <= 0x92) || vk == 0xA3 || vk == 0xA5;
    }

    static void SendKeyRaw(int vk, bool up)
    {
        uint flags = (IsExtended(vk) ? KEYEVENTF_EXTENDEDKEY : 0) | (up ? KEYEVENTF_KEYUP : 0);
        if (IntPtr.Size == 8)
        {
            var a = new INPUT64[1];
            a[0].type = INPUT_KEYBOARD; a[0].ki.wVk = (ushort)vk; a[0].ki.wScan = 0; a[0].ki.dwFlags = flags;
            SendInput(1, a, Marshal.SizeOf(typeof(INPUT64)));
        }
        else
        {
            var a = new INPUT32[1];
            a[0].type = INPUT_KEYBOARD; a[0].ki.wVk = (ushort)vk; a[0].ki.wScan = 0; a[0].ki.dwFlags = flags;
            SendInput(1, a, Marshal.SizeOf(typeof(INPUT32)));
        }
    }

    public static void Move(int dx, int dy)
    {
        if (dx == 0 && dy == 0) return;
        SendMouseRaw(dx, dy, 0, MOUSEEVENTF_MOVE);
    }

    public static void Scroll(int dx, int dy)
    {
        if (dy != 0) SendMouseRaw(0, 0, dy, MOUSEEVENTF_WHEEL);
        if (dx != 0) SendMouseRaw(0, 0, dx, MOUSEEVENTF_HWHEEL);
    }

    static void ButtonFlags(string button, bool down, out uint flag)
    {
        switch ((button ?? "left").ToLowerInvariant())
        {
            case "right": flag = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP; break;
            case "middle": flag = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP; break;
            case "left": flag = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP; break;
            default: throw new ArgumentException("Unknown mouse button.");
        }
    }

    public static void Button(string button, string action)
    {
        string act = (action ?? "click").ToLowerInvariant();
        uint flag;
        if (act == "down") { ButtonFlags(button, true, out flag); SendMouseRaw(0, 0, 0, flag); return; }
        if (act == "up") { ButtonFlags(button, false, out flag); SendMouseRaw(0, 0, 0, flag); return; }
        ButtonFlags(button, true, out flag); SendMouseRaw(0, 0, 0, flag);
        Thread.Sleep(35);
        ButtonFlags(button, false, out flag); SendMouseRaw(0, 0, 0, flag);
        if (act == "double") { Thread.Sleep(55); ButtonFlags(button, true, out flag); SendMouseRaw(0, 0, 0, flag); Thread.Sleep(35); ButtonFlags(button, false, out flag); SendMouseRaw(0, 0, 0, flag); }
    }

    public static void TypeText(string text)
    {
        if (text == null) return;
        string[] parts = text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        for (int p = 0; p < parts.Length; p++)
        {
            if (p > 0) { SendKeyRaw(0x0D, false); SendKeyRaw(0x0D, true); Thread.Sleep(8); }
            string part = parts[p];
            for (int i = 0; i < part.Length; i++)
            {
                char ch = part[i];
                if (ch == '\t') { SendKeyRaw(0x09, false); SendKeyRaw(0x09, true); Thread.Sleep(8); continue; }
                if (ch == '\b') { SendKeyRaw(0x08, false); SendKeyRaw(0x08, true); Thread.Sleep(8); continue; }
                if (IntPtr.Size == 8)
                {
                    var a = new INPUT64[2];
                    a[0].type = INPUT_KEYBOARD; a[0].ki.wScan = ch; a[0].ki.dwFlags = KEYEVENTF_UNICODE;
                    a[1].type = INPUT_KEYBOARD; a[1].ki.wScan = ch; a[1].ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
                    SendInput(2, a, Marshal.SizeOf(typeof(INPUT64)));
                }
                else
                {
                    var a = new INPUT32[2];
                    a[0].type = INPUT_KEYBOARD; a[0].ki.wScan = ch; a[0].ki.dwFlags = KEYEVENTF_UNICODE;
                    a[1].type = INPUT_KEYBOARD; a[1].ki.wScan = ch; a[1].ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
                    SendInput(2, a, Marshal.SizeOf(typeof(INPUT32)));
                }
                Thread.Sleep(4);
            }
        }
    }

    static int Vk(string raw)
    {
        string t = (raw ?? "").Trim().ToLowerInvariant();
        if (t.Length == 1)
        {
            char c = char.ToUpperInvariant(t[0]);
            if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (int)c;
        }
        switch (t)
        {
            case "ctrl": case "control": return 0x11;
            case "alt": case "menu": return 0x12;
            case "shift": return 0x10;
            case "win": case "lwin": case "windows": return 0x5B;
            case "rwin": return 0x5C;
            case "enter": case "return": return 0x0D;
            case "esc": case "escape": return 0x1B;
            case "tab": return 0x09;
            case "space": case "spacebar": return 0x20;
            case "backspace": case "back": return 0x08;
            case "delete": case "del": return 0x2E;
            case "insert": case "ins": return 0x2D;
            case "up": case "arrowup": return 0x26;
            case "down": case "arrowdown": return 0x28;
            case "left": case "arrowleft": return 0x25;
            case "right": case "arrowright": return 0x27;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": case "pgup": return 0x21;
            case "pagedown": case "pgdn": return 0x22;
            case "capslock": return 0x14;
            case "printscreen": case "prtsc": return 0x2C;
            case "numlock": return 0x90;
            case "scrolllock": return 0x91;
            case "pause": return 0x13;
            case "apps": case "contextmenu": return 0x5D;
            case "volumeup": return 0xAF;
            case "volumedown": return 0xAE;
            case "volumemute": case "mute": return 0xAD;
            case "mediaplaypause": case "playpause": return 0xB3;
            case "medianext": case "nexttrack": return 0xB0;
            case "mediaprev": case "prevtrack": return 0xB1;
            case "mediastop": case "stopmedia": return 0xB2;
            case "plus": return 0xBB;
            case "minus": return 0xBD;
            case "comma": return 0xBC;
            case "period": return 0xBE;
            case "slash": return 0xBF;
            case "semicolon": return 0xBA;
            case "quote": return 0xDE;
            case "bracketleft": return 0xDB;
            case "bracketright": return 0xDD;
            case "backslash": return 0xDC;
            case "backtick": return 0xC0;
            case "equals": return 0xBB;
            default:
                if (t.Length >= 2 && t[0] == 'f')
                {
                    int n;
                    if (int.TryParse(t.Substring(1), out n) && n >= 1 && n <= 24) return 0x70 + (n - 1);
                }
                throw new ArgumentException("Unknown key: " + raw);
        }
    }

    public static void Key(string combo)
    {
        if (string.IsNullOrWhiteSpace(combo)) throw new ArgumentException("Key is empty.");
        string[] tokens = combo.Split('+');
        var vks = new List<int>();
        foreach (string token in tokens) { if (token.Trim().Length > 0) vks.Add(Vk(token)); }
        if (vks.Count == 0) throw new ArgumentException("Key is empty.");
        for (int i = 0; i < vks.Count - 1; i++) SendKeyRaw(vks[i], false);
        Thread.Sleep(18);
        SendKeyRaw(vks[vks.Count - 1], false);
        Thread.Sleep(22);
        SendKeyRaw(vks[vks.Count - 1], true);
        for (int i = vks.Count - 2; i >= 0; i--) { Thread.Sleep(10); SendKeyRaw(vks[i], true); }
    }

    /** True when the active Windows control has a text caret (a place to type). */
    public static bool HasTextCaret()
    {
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) return false;
        uint pid;
        uint tid = GetWindowThreadProcessId(fg, out pid);
        if (tid == 0) return false;
        GUITHREADINFO g = new GUITHREADINFO();
        g.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
        if (!GetGUIThreadInfo(tid, ref g)) return false;
        return g.hwndCaret != IntPtr.Zero;
    }

    public static void MonitorOff() { PostMessage(new IntPtr(0xFFFF), 0x0112, new IntPtr(0xF170), new IntPtr(2)); }
    public static bool Sleep() { Thread.Sleep(350); return SetSuspendState(false, true, true); }
    public static void Lock() { Thread.Sleep(250); LockWorkStation(); }

    public static string[] Windows()
    {
        var titles = new List<string>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            var sb = new System.Text.StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (title.Length > 0 && !titles.Contains(title)) titles.Add(title);
            return titles.Count < 16;
        }, IntPtr.Zero);
        return titles.ToArray();
    }

    public static bool Activate(string wanted)
    {
        if (string.IsNullOrWhiteSpace(wanted)) return false;
        bool found = false;
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            var sb = new System.Text.StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            if (string.Equals(sb.ToString().Trim(), wanted, StringComparison.OrdinalIgnoreCase))
            {
                ShowWindow(hWnd, 9);
                SetForegroundWindow(hWnd);
                found = true;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
'@

$uiaReady = $false
try { Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop; Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop; $uiaReady = $true } catch { }

function Test-TextFocus {
    try { if ([RoomDeckInput]::HasTextCaret()) { return $true } } catch { }
    if (-not $uiaReady) { return $false }
    try {
        $el = [System.Windows.Automation.AutomationElement]::FocusedElement
        if ($null -eq $el) { return $false }
        $ct = $el.Current.ControlType.ProgrammaticName
        if ($ct -eq 'ControlType.Edit' -or $ct -eq 'ControlType.Document' -or $ct -eq 'ControlType.ComboBox') { return $true }
    } catch { }
    return $false
}

function Find-StremioResume([string]$wanted = '') {
    if (-not $uiaReady) { return $null }
    # When a title is given, press Resume only after the window shows that item, so a page that was
    # already open (Stremio running on another details page or on the player) is never mis-clicked.
    $needle = if ($wanted) { $wanted.Trim().ToLowerInvariant() } else { '' }
    $checkTitle = ($needle.Length -ge 3)
    $procs = @(Get-Process -Name 'stremio-shell-ng', 'stremio' -ErrorAction SilentlyContinue)
    foreach ($p in $procs) {
        if ($p.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        $root = $null
        try { $root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle) } catch { }
        if ($null -eq $root) { continue }
        $all = $null
        try { $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) } catch { }
        if ($null -eq $all) { continue }
        $resume = $null
        $titleSeen = -not $checkTitle
        foreach ($row in $all) {
            try {
                $name = [string]$row.Current.Name
                $help = [string]$row.Current.HelpText
                if ($null -eq $resume -and ($help -eq 'Resume' -or $name -match '^Resume\b')) { $resume = $row }
                if (-not $titleSeen -and $name) {
                    if ($name.ToLowerInvariant().Contains($needle)) { $titleSeen = $true }
                }
                if ($null -ne $resume -and $titleSeen) { return $resume }
            } catch { }
        }
    }
    return $null
}

Write-Output 'READY'

while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $parts = $line -split "`t", 2
    $id = $parts[0]
    $command = if ($parts.Length -gt 1) { $parts[1] } else { '' }
    try {
        $space = $command.IndexOf(' ')
        $name = if ($space -ge 0) { $command.Substring(0, $space) } else { $command }
        $arg = if ($space -ge 0) { $command.Substring($space + 1) } else { '' }
        switch ($name) {
            'move' {
                $xy = $arg -split ' '
                [RoomDeckInput]::Move([int]$xy[0], [int]$xy[1])
            }
            'scroll' {
                $xy = $arg -split ' '
                [RoomDeckInput]::Scroll([int]$xy[0], [int]$xy[1])
            }
            'button' {
                $ba = $arg -split ' ', 2
                [RoomDeckInput]::Button($ba[0], $(if ($ba.Length -gt 1) { $ba[1] } else { 'click' }))
                Write-Output "$id`tOK"
            }
            'key' {
                [RoomDeckInput]::Key($arg)
                Write-Output "$id`tOK"
            }
            'text' {
                $decoded = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($arg))
                [RoomDeckInput]::TypeText($decoded)
                Write-Output "$id`tOK"
            }
            'sleep' {
                [void][RoomDeckInput]::Sleep()
                Write-Output "$id`tOK"
            }
            'lock' {
                [RoomDeckInput]::Lock()
                Write-Output "$id`tOK"
            }
            'monitoroff' {
                [RoomDeckInput]::MonitorOff()
                Write-Output "$id`tOK"
            }
            'windows' {
                $json = ConvertTo-Json -InputObject @([RoomDeckInput]::Windows()) -Compress
                $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
                Write-Output "$id`tOK`t$b64"
            }
            'window' {
                $title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($arg))
                if (-not [RoomDeckInput]::Activate($title)) { throw 'That window is no longer open.' }
                Write-Output "$id`tOK"
            }
            'focus' {
                if (Test-TextFocus) { Write-Output "$id`tOK`ttext" } else { Write-Output "$id`tOK`tnone" }
            }
            'stremio-resume' {
                if (-not $uiaReady) { throw 'Stremio control needs Windows UI Automation.' }
                $wanted = ''
                if ($arg) {
                    try { $wanted = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($arg)) } catch { $wanted = '' }
                }
                $deadline = (Get-Date).AddSeconds(22)
                $el = $null
                while ((Get-Date) -lt $deadline -and $null -eq $el) {
                    $proc = @(Get-Process -Name 'stremio-shell-ng', 'stremio' -ErrorAction SilentlyContinue) | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
                    if ($proc) {
                        try { [void][RoomDeckInput]::Activate($proc.MainWindowTitle) } catch { }
                        $el = Find-StremioResume $wanted
                    }
                    if ($null -eq $el) { Start-Sleep -Milliseconds 500 }
                }
                if ($null -eq $el) {
                    if ($wanted) { throw "Stremio did not show the Resume button for the item on this page. Open Stremio and sign in." }
                    throw 'Stremio did not show a Resume button. Open Stremio and sign in.'
                }
                $inv = $null
                if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$inv)) {
                    $inv.Invoke()
                    Write-Output "$id`tOK"
                } else {
                    $sel = $null
                    if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$sel)) {
                        $sel.Select()
                        Write-Output "$id`tOK"
                    } else { throw 'The Stremio Resume button cannot be pressed.' }
                }
            }
            default { throw "Unknown command: $name" }
        }
    }
    catch {
        $msg = ($_.Exception.Message -replace "[`r`n`t]+", ' ').Trim()
        Write-Output "$id`tERR`t$msg"
    }
}
