# Run the foreground tests on a new, temporary Windows desktop. Never switch
# the input desktop, alter its permissions, or send input to the user's apps.
param(
    [ValidateSet('font','smoke')][string]$Test = 'font',
    [ValidateSet('system','1','1.25','1.5','1.75','2')][string]$Scale = 'system'
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class AuraTestDesktop {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Startup {
        public int cb;
        public string reserved, desktop, title;
        public int x,y,width,height,xchars,ychars,fill,flags;
        public short show,size;
        public IntPtr data,input,output,error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Child { public IntPtr process,thread; public int pid,tid; }
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, int access, IntPtr security);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateProcess(string file, string command, IntPtr a, IntPtr b, bool inherit,
        int flags, IntPtr env, string dir, ref Startup startup, out Child child);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out int code);
    public static int Run(string node, string root, string args) {
        var name = "AuraTest" + Guid.NewGuid().ToString("N");
        var desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 2, IntPtr.Zero);
        if (desktop == IntPtr.Zero) throw new Win32Exception();
        try {
            var start = new Startup { cb = Marshal.SizeOf(typeof(Startup)), desktop = name };
            Child child;
            if (!CreateProcess(node, "\""+node+"\" "+args, IntPtr.Zero, IntPtr.Zero, true,
                    0, IntPtr.Zero, root, ref start, out child)) throw new Win32Exception();
            try {
                int code;
                if (WaitForSingleObject(child.process, 0xffffffff) != 0 ||
                    !GetExitCodeProcess(child.process, out code)) throw new Win32Exception();
                return code;
            } finally { CloseHandle(child.thread); CloseHandle(child.process); }
        } finally { CloseDesktop(desktop); }
    }
}
'@
$entry = if ($Test -eq 'font') { 'scripts/windows-font.js' } else { 'scripts/start.js scripts/smoke.js' }
if ($Test -eq 'smoke' -and $Scale -ne 'system') {
    $entry += " --force-device-scale-factor=$Scale"
}
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$root = Split-Path -Parent $PSScriptRoot
exit [AuraTestDesktop]::Run($node, $root, $entry)
