param([string]$RequestPath,[string]$ResponsePath)
# One-shot helper executed in the configured account's interactive guest session.
$ErrorActionPreference = 'Stop'
function Write-Response($value) {
    $temporary = $ResponsePath + '.tmp'
    [IO.File]::WriteAllText($temporary,($value|ConvertTo-Json -Depth 12 -Compress),(New-Object Text.UTF8Encoding($false)))
    [IO.File]::Move($temporary,$ResponsePath)
}
try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DesyncedDesktop {
 [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
 [StructLayout(LayoutKind.Sequential)] public struct Mouse { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Sequential)] public struct Keyboard { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Explicit)] public struct Union { [FieldOffset(0)] public Mouse mouse; [FieldOffset(0)] public Keyboard keyboard; }
 [StructLayout(LayoutKind.Sequential)] public struct Input { public uint type; public Union value; }
 [DllImport("user32.dll",SetLastError=true)] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll",SetLastError=true)] public static extern uint SendInput(uint count,Input[] inputs,int size);
 [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll",SetLastError=true)] public static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
 [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desktop);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback,IntPtr data);
 public delegate bool EnumProc(IntPtr hwnd,IntPtr data);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd,System.Text.StringBuilder value,int max);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
 [StructLayout(LayoutKind.Sequential)] public struct Rect {public int left,top,right,bottom;}
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 public static void EmitMouse(uint flags){EmitMouse(flags,0);}
 public static void EmitMouse(uint flags,uint data) { var e=new Input{type=0,value=new Union{mouse=new Mouse{flags=flags,data=data}}}; Send(e); }
 public static void EmitKey(ushort vk,ushort scan,uint flags) {var e=new Input{type=1,value=new Union{keyboard=new Keyboard{vk=vk,scan=scan,flags=flags}}};Send(e);}
 private static void Send(Input input) {if(SendInput(1,new[]{input},Marshal.SizeOf(typeof(Input)))!=1)throw new InvalidOperationException("Windows rejected desktop input; check session, lock state and privilege level");}
}
'@
    [void][DesyncedDesktop]::SetProcessDpiAwarenessContext([IntPtr](-4))
    if ([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { throw 'Computer Use needs an interactive guest desktop, not session 0' }
    $desktop = [DesyncedDesktop]::OpenInputDesktop(0,$false,0x0100)
    if ($desktop -eq [IntPtr]::Zero) { throw 'Guest desktop is locked, protected or unavailable. Sign in and unlock the configured account.' }
    [void][DesyncedDesktop]::CloseDesktop($desktop)
    $request = [IO.File]::ReadAllText($RequestPath) | ConvertFrom-Json
    $screens = @([Windows.Forms.Screen]::AllScreens | ForEach-Object { @{id=$_.DeviceName;name=$_.DeviceName;x=$_.Bounds.X;y=$_.Bounds.Y;width=$_.Bounds.Width;height=$_.Bounds.Height;primary=$_.Primary} })
    $result = $null
    if ($request.action -eq 'inspect') {
        $windows = New-Object 'System.Collections.Generic.List[object]'
        $callback = [DesyncedDesktop+EnumProc] {
            param($hwnd,$unused)
            if ([DesyncedDesktop]::IsWindowVisible($hwnd)) {
                $title = New-Object Text.StringBuilder(512)
                [void][DesyncedDesktop]::GetWindowText($hwnd,$title,512)
                if ($title.Length -gt 0 -and $windows.Count -lt 150) {
                    $rect = New-Object DesyncedDesktop+Rect
                    [void][DesyncedDesktop]::GetWindowRect($hwnd,[ref]$rect)
                    $windows.Add(@{id=$hwnd.ToInt64();title=$title.ToString();x=$rect.left;y=$rect.top;width=$rect.right-$rect.left;height=$rect.bottom-$rect.top;focused=($hwnd -eq [DesyncedDesktop]::GetForegroundWindow())})
                }
            }
            return $true
        }
        [void][DesyncedDesktop]::EnumWindows($callback,[IntPtr]::Zero)
        $result = @{displays=$screens;windows=@($windows.ToArray());target='guest'}
    } else {
        $screen = if ($request.display) { @($screens | Where-Object {$_.id -eq $request.display.id})[0] } elseif ($request.displayId) { @($screens | Where-Object {$_.id -eq $request.displayId})[0] } else { @($screens | Where-Object {$_.primary})[0] }
        if (-not $screen) { throw 'Guest display not found' }
        if ($request.display) { foreach ($key in @('x','y','width','height')) {if ($screen[$key] -ne $request.display.$key) {throw 'Guest display geometry changed. Capture a new screenshot.'}} }
        function Get-Point($x,$y) {
            if ($null -eq $x -or $null -eq $y -or $request.imageWidth -le 0 -or $request.imageHeight -le 0 -or $x -lt 0 -or $y -lt 0 -or $x -ge $request.imageWidth -or $y -ge $request.imageHeight) {throw 'Coordinates must lie inside the latest guest screenshot'}
            @([int]($screen.x+[Math]::Floor($x*$screen.width/$request.imageWidth)),[int]($screen.y+[Math]::Floor($y*$screen.height/$request.imageHeight)))
        }
        function Move-To($point) { if (-not [DesyncedDesktop]::SetCursorPos($point[0],$point[1])) {throw 'Guest cursor movement failed'} }
        switch ($request.action) {
            'screenshot' {}
            'wait' {Start-Sleep -Seconds ([Math]::Min(5,[Math]::Max(1,[int]$request.seconds)))}
            'move_mouse' {Move-To (Get-Point $request.x $request.y)}
            'click' {
                Move-To (Get-Point $request.x $request.y)
                $flags = switch ($request.button) {'right' {@(8,16)} 'middle' {@(32,64)} default {@(2,4)}}
                $count = [Math]::Min(2,[Math]::Max(1,[int]$request.clickCount))
                for ($i=0;$i -lt $count;$i++) {try {[DesyncedDesktop]::EmitMouse($flags[0])} finally {[DesyncedDesktop]::EmitMouse($flags[1])};Start-Sleep -Milliseconds 80}
            }
            'drag' {
                $from = Get-Point $request.x $request.y; $to = Get-Point $request.toX $request.toY
                Move-To $from
                try {
                    [DesyncedDesktop]::EmitMouse(2)
                    for ($step=1;$step -le 20;$step++) {Move-To @([int]($from[0]+($to[0]-$from[0])*$step/20),[int]($from[1]+($to[1]-$from[1])*$step/20));Start-Sleep -Milliseconds 15}
                } finally {[DesyncedDesktop]::EmitMouse(4)}
            }
            'scroll' {
                Move-To (Get-Point $request.x $request.y)
                $amount = [Math]::Min(20,[Math]::Max(1,[int]$request.amount))*120
                $flag = if ($request.direction -in @('left','right')) {0x1000} else {0x0800}
                if ($request.direction -in @('down','left')) {$amount = -$amount}
                $data = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$amount),0)
                [DesyncedDesktop]::EmitMouse($flag,$data)
            }
            'type' {
                if ($request.text.Length -gt 8000) {throw 'Text exceeds the guest input limit'}
                foreach ($character in $request.text.ToCharArray()) {try {[DesyncedDesktop]::EmitKey(0,[ushort]$character,4)} finally {[DesyncedDesktop]::EmitKey(0,[ushort]$character,6)}}
            }
            'key' {
                $names = @{ctrl=17;control=17;alt=18;option=18;shift=16;meta=91;command=91;super=91;win=91;enter=13;return=13;tab=9;escape=27;esc=27;backspace=8;delete=46;home=36;end=35;pageup=33;pagedown=34;arrowup=38;arrowdown=40;arrowleft=37;arrowright=39;space=32}
                $keys = @($request.keys | ForEach-Object {
                    $key = ([string]$_).ToLowerInvariant()
                    if ($names.ContainsKey($key)) {$names[$key]} elseif ($key -match '^f([1-9]|1[0-2])$') {111+[int]$Matches[1]} elseif ($key -match '^[a-z0-9]$') {[int][char]$key.ToUpperInvariant()} else {throw ('Unsupported guest key: '+$key)}
                })
                $pressed = New-Object 'System.Collections.Generic.List[int]'
                try {foreach ($key in $keys) {$flag=if ($key -in @(33,34,35,36,37,38,39,40,45,46,91)) {1} else {0};[DesyncedDesktop]::EmitKey([ushort]$key,0,$flag);$pressed.Add($key)}}
                finally {for ($i=$pressed.Count-1;$i -ge 0;$i--) {$flag=if ($pressed[$i] -in @(33,34,35,36,37,38,39,40,45,46,91)) {3} else {2};[DesyncedDesktop]::EmitKey([ushort]$pressed[$i],0,$flag)}}
            }
            default {throw 'Unknown guest Computer Use action'}
        }
        Start-Sleep -Milliseconds 200
        $bitmap = New-Object Drawing.Bitmap($screen.width,$screen.height)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $scaled = $null; $drawing = $null; $stream = New-Object IO.MemoryStream
        try {
            $graphics.CopyFromScreen($screen.x,$screen.y,0,0,$bitmap.Size)
            $ratio = [Math]::Min(1,[Math]::Min(1600/$screen.width,1600/$screen.height))
            $width = [Math]::Max(1,[int][Math]::Floor($screen.width*$ratio)); $height = [Math]::Max(1,[int][Math]::Floor($screen.height*$ratio))
            $scaled = New-Object Drawing.Bitmap($width,$height)
            $drawing = [Drawing.Graphics]::FromImage($scaled)
            $drawing.DrawImage($bitmap,0,0,$width,$height)
            $scaled.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
            if ($stream.Length -gt 1500000) {throw 'Guest screenshot exceeds the image budget'}
            $result = @{success=$true;target='guest';frameId=[Guid]::NewGuid().ToString();display=$screen;image=@{mimeType='image/jpeg';data=[Convert]::ToBase64String($stream.ToArray());width=$width;height=$height}}
        } finally {if ($drawing) {$drawing.Dispose()};if ($scaled) {$scaled.Dispose()};$graphics.Dispose();$bitmap.Dispose();$stream.Dispose()}
    }
    Write-Response $result
} catch {
    Write-Response @{error=$_.Exception.Message}
    exit 1
}
