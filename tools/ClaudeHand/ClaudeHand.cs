// ClaudeHand - visible "Claude" ghost cursor + polite input for Claude's DIY computer use.
//   ClaudeHand click X Y [right|double] [-bg]   glide the orange cursor to X,Y and click
//        default: posts the click straight to the window under X,Y (your real mouse never moves);
//        add -real when an app ignores that: waits until you pause your mouse, clicks in ~40 ms
//        and puts your pointer back where it was.
//   ClaudeHand point X Y                        only show where Claude is looking (no click)
//   ClaudeHand type X Y "text"                  type into the control under X,Y without stealing focus
//   ClaudeHand keys "{ENTER}"                    SendKeys to the foreground window (needs focus)
//   ClaudeHand scroll X Y DELTA                  wheel scroll at X,Y (posted; mouse not moved)
//   ClaudeHand shot OUT.png [X Y W H]            screenshot (optionally a region - cheaper to read)
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

static class N {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; public POINT(int x, int y) { X = x; Y = y; } }
    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
    [StructLayout(LayoutKind.Sequential)] public struct LASTINPUT { public uint cbSize, dwTime; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
    [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref POINT pos, ref SIZE size, IntPtr src, ref POINT srcPos, int key, ref BLEND b, int flags);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUT l);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}

class Ghost : Form {
    const int S = 130;                         // overlay bitmap size
    public Ghost() {
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
        Size = new Size(S, S); TopMost = true;
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var c = base.CreateParams; c.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8 | 0x08000000; return c; } // layered, transparent, toolwindow, topmost, noactivate
    }
    // draw the neon pointer (+ optional click ripple 0..1) and push it to the screen at tip position x,y
    public void Draw(int x, int y, float ripple, float alpha) {
        using (var bmp = new Bitmap(S, S, PixelFormat.Format32bppArgb))
        using (var g = Graphics.FromImage(bmp)) {
            g.SmoothingMode = SmoothingMode.AntiAlias; g.Clear(Color.Transparent);
            int ox = 14, oy = 12;              // tip offset inside the bitmap
            if (ripple > 0) {
                float r = 6 + ripple * 18; int a = (int)(200 * (1 - ripple));
                using (var p = new Pen(Color.FromArgb(a, 255, 120, 60), 3f)) g.DrawEllipse(p, ox - r, oy - r, r * 2, r * 2);
            }
            g.TranslateTransform(ox, oy); g.ScaleTransform(1.4f, 1.4f); g.TranslateTransform(-ox, -oy);
            var pts = new PointF[] { new PointF(ox, oy), new PointF(ox, oy + 24), new PointF(ox + 6.5f, oy + 18.5f),
                                     new PointF(ox + 11, oy + 28), new PointF(ox + 15, oy + 26), new PointF(ox + 10.5f, oy + 17), new PointF(ox + 18, oy + 17) };
            for (int i = 5; i >= 1; i--)        // neon glow
                using (var p = new Pen(Color.FromArgb(34, 255, 110, 50), i * 2.8f) { LineJoin = LineJoin.Round }) g.DrawPolygon(p, pts);
            using (var b = new LinearGradientBrush(new PointF(ox, oy), new PointF(ox + 14, oy + 28), Color.FromArgb(255, 255, 150, 95), Color.FromArgb(255, 232, 90, 45))) g.FillPolygon(b, pts);
            using (var p = new Pen(Color.FromArgb(255, 255, 235, 220), 1.4f) { LineJoin = LineJoin.Round }) g.DrawPolygon(p, pts);
            g.ResetTransform();                 // "Claude" tag
            using (var f = new Font("Segoe UI Semibold", 8.5f)) {
                var ts = g.MeasureString("Claude", f); var rect = new RectangleF(ox + 26, oy + 38, ts.Width + 12, ts.Height + 4);
                using (var path = new GraphicsPath()) { float r = rect.Height / 2;
                    path.AddArc(rect.X, rect.Y, r * 2, r * 2, 90, 180); path.AddArc(rect.Right - r * 2, rect.Y, r * 2, r * 2, 270, 180); path.CloseFigure();
                    using (var b = new SolidBrush(Color.FromArgb(235, 226, 100, 55))) g.FillPath(b, path);
                    using (var p = new Pen(Color.FromArgb(120, 255, 220, 200), 1f)) g.DrawPath(p, path); }
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                g.DrawString("Claude", f, Brushes.White, rect.X + 6, rect.Y + 2);
            }
            Push(bmp, x - ox, y - oy, alpha);
        }
    }
    void Push(Bitmap bmp, int left, int top, float alpha) {
        IntPtr screen = N.GetDC(IntPtr.Zero), mem = N.CreateCompatibleDC(screen), hb = bmp.GetHbitmap(Color.FromArgb(0)), old = N.SelectObject(mem, hb);
        var size = new N.SIZE { cx = bmp.Width, cy = bmp.Height }; var src = new N.POINT(0, 0); var pos = new N.POINT(left, top);
        var bl = new N.BLEND { Op = 0, Flags = 0, Alpha = (byte)(255 * alpha), Format = 1 };
        N.UpdateLayeredWindow(Handle, screen, ref pos, ref size, mem, ref src, 0, ref bl, 2);
        N.SelectObject(mem, old); N.DeleteObject(hb); N.DeleteDC(mem); N.ReleaseDC(IntPtr.Zero, screen);
    }
}

static class P {
    static string PosFile { get { return Path.Combine(Path.GetTempPath(), "claudehand.pos"); } }
    static N.POINT Last() {
        try { var a = File.ReadAllText(PosFile).Split(','); return new N.POINT(int.Parse(a[0]), int.Parse(a[1])); }
        catch { var b = Screen.PrimaryScreen.Bounds; return new N.POINT(b.Width / 2, b.Height / 2); }
    }
    static IntPtr L(int x, int y) { return (IntPtr)((y << 16) | (x & 0xFFFF)); }
    static uint IdleMs() { var l = new N.LASTINPUT { cbSize = 8 }; N.GetLastInputInfo(ref l); return (uint)Environment.TickCount - l.dwTime; }

    // glide from the last spot to x,y; act() runs at arrival; then a short ripple + fade
    static void Show(int x, int y, Action act) {
        var g = new Ghost(); var from = Last();
        g.Show(); Application.DoEvents();
        int steps = 18;
        for (int i = 1; i <= steps; i++) {
            double t = i / (double)steps, e = 1 - Math.Pow(1 - t, 3);           // ease-out
            g.Draw((int)(from.X + (x - from.X) * e), (int)(from.Y + (y - from.Y) * e), 0, 1); Application.DoEvents(); Thread.Sleep(14);
        }
        if (act != null) act();
        for (int i = 1; i <= 10; i++) { g.Draw(x, y, act != null ? i / 10f : 0, 1); Application.DoEvents(); Thread.Sleep(16); }
        Thread.Sleep(380);
        for (int i = 9; i >= 0; i--) { g.Draw(x, y, 0, i / 10f); Application.DoEvents(); Thread.Sleep(18); }
        g.Close();
        File.WriteAllText(PosFile, x + "," + y);
    }

    static void PostClick(int x, int y, string kind) {
        IntPtr h = N.WindowFromPoint(new N.POINT(x, y)); var c = new N.POINT(x, y); N.ScreenToClient(h, ref c); IntPtr l = L(c.X, c.Y);
        uint down = kind == "right" ? 0x204u : 0x201u, up = kind == "right" ? 0x205u : 0x202u, mk = kind == "right" ? 2u : 1u;
        N.PostMessage(h, 0x200, IntPtr.Zero, l);
        N.PostMessage(h, down, (IntPtr)mk, l); Thread.Sleep(25); N.PostMessage(h, up, IntPtr.Zero, l);
        if (kind == "double") { Thread.Sleep(40); N.PostMessage(h, 0x203, (IntPtr)1, l); N.PostMessage(h, up, IntPtr.Zero, l); }
    }
    static void RealClick(int x, int y, string kind) {
        for (int w = 0; w < 100 && IdleMs() < 600; w++) Thread.Sleep(50);   // wait (max 5 s) until the owner pauses the mouse
        N.POINT keep; N.GetCursorPos(out keep);
        uint down = kind == "right" ? 0x0008u : 0x0002u, up = kind == "right" ? 0x0010u : 0x0004u;
        N.SetCursorPos(x, y); Thread.Sleep(15);
        int n = kind == "double" ? 2 : 1;
        for (int i = 0; i < n; i++) {
            var inp = new N.INPUT[] { new N.INPUT { type = 0, mi = new N.MOUSEINPUT { flags = down } }, new N.INPUT { type = 0, mi = new N.MOUSEINPUT { flags = up } } };
            N.SendInput(2, inp, Marshal.SizeOf(typeof(N.INPUT))); Thread.Sleep(30);
        }
        N.SetCursorPos(keep.X, keep.Y);
    }

    [STAThread]
    static int Main(string[] a) {
        N.SetProcessDPIAware();
        if (a.Length == 0) { Console.WriteLine("usage: click|point|type|keys|scroll|shot ..."); return 1; }
        string cmd = a[0].ToLower();
        bool real = Array.IndexOf(a, "-real") >= 0;
        try {
            if (cmd == "click") {
                int x = int.Parse(a[1]), y = int.Parse(a[2]); string kind = a.Length > 3 && !a[3].StartsWith("-") ? a[3] : "left";
                Show(x, y, () => { if (real) RealClick(x, y, kind); else PostClick(x, y, kind); });
                Console.WriteLine((real ? "real" : "posted") + " " + kind + " click " + x + "," + y);
            } else if (cmd == "point") {
                int x = int.Parse(a[1]), y = int.Parse(a[2]); Show(x, y, null); Console.WriteLine("pointing " + x + "," + y);
            } else if (cmd == "type") {
                int x = int.Parse(a[1]), y = int.Parse(a[2]); string text = a[3];
                Show(x, y, () => { IntPtr h = N.WindowFromPoint(new N.POINT(x, y)); foreach (char ch in text) { N.PostMessage(h, 0x102, (IntPtr)ch, IntPtr.Zero); Thread.Sleep(4); } });
                Console.WriteLine("typed " + text.Length + " chars");
            } else if (cmd == "keys") {
                SendKeys.SendWait(a[1]); Console.WriteLine("sent keys");
            } else if (cmd == "scroll") {
                int x = int.Parse(a[1]), y = int.Parse(a[2]), d = int.Parse(a[3]);
                Show(x, y, () => { IntPtr h = N.WindowFromPoint(new N.POINT(x, y)); N.PostMessage(h, 0x20A, (IntPtr)(d << 16), L(x, y)); });
                Console.WriteLine("scrolled " + d);
            } else if (cmd == "shot") {
                Rectangle r = a.Length >= 6 ? new Rectangle(int.Parse(a[2]), int.Parse(a[3]), int.Parse(a[4]), int.Parse(a[5])) : Screen.PrimaryScreen.Bounds;
                using (var bmp = new Bitmap(r.Width, r.Height)) using (var g = Graphics.FromImage(bmp)) { g.CopyFromScreen(r.Location, Point.Empty, r.Size); bmp.Save(a[1], ImageFormat.Png); }
                Console.WriteLine("saved " + r.Width + "x" + r.Height);
            } else { Console.WriteLine("unknown command"); return 1; }
        } catch (Exception e) { Console.WriteLine("error: " + e.Message); return 1; }
        return 0;
    }
}
