using System;
using System.Runtime.InteropServices;

class WinFrame {
  [DllImport("user32.dll")]
  public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

  [DllImport("user32.dll")]
  public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  static int Main(string[] args) {
    if (args.Length < 1) return 2;
    long value;
    if (!long.TryParse(args[0], out value)) return 2;
    IntPtr hwnd = new IntPtr(value);
    int style = GetWindowLong(hwnd, -16);
    style &= ~0x00C00000;
    style &= ~0x00040000;
    style &= ~0x00080000;
    SetWindowLong(hwnd, -16, style);
    SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, 0x0037);
    return 0;
  }
}
