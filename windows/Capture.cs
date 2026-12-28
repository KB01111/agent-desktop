using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Drawing = System.Drawing;
using Forms = System.Windows.Forms;

static class Capture
{
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr target, uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmFlush();
    struct RECT { public int Left, Top, Right, Bottom; }

    public static BitmapSource Read(string kind, IntPtr target)
    {
        var bounds = Forms.Screen.FromHandle(target).Bounds;
        if (kind == "Window")
        {
            RECT rect;
            if (IsIconic(target) || !GetWindowRect(target, out rect)) throw new InvalidOperationException();
            bounds = Drawing.Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
        }
        if (bounds.Width < 2 || bounds.Height < 2 || (long)bounds.Width * bounds.Height > 50000000)
            throw new InvalidOperationException();
        DwmFlush();
        using (var bitmap = new Drawing.Bitmap(bounds.Width, bounds.Height, Drawing.Imaging.PixelFormat.Format24bppRgb))
        using (var g = Drawing.Graphics.FromImage(bitmap))
        using (var stream = new MemoryStream())
        {
            if (kind == "Window")
            {
                var dc = g.GetHdc();
                try { if (!PrintWindow(target, dc, 2)) throw new InvalidOperationException(); }
                finally { g.ReleaseHdc(dc); }
            }
            else
            {
                g.CopyFromScreen(bounds.Location, Drawing.Point.Empty, bounds.Size);
            }
            bitmap.Save(stream, Drawing.Imaging.ImageFormat.Bmp);
            stream.Position = 0;
            var frame = BitmapFrame.Create(stream, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
            return kind == "Area" ? SelectArea(bounds, frame) : frame;
        }
    }

    static BitmapSource SelectArea(Drawing.Rectangle screen, BitmapSource frame)
    {
        var pane = new Canvas { Background = new ImageBrush(frame) { Stretch = Stretch.Fill } };
        var layer = new Window
        {
            WindowStyle = WindowStyle.None,
            ResizeMode = ResizeMode.NoResize,
            ShowInTaskbar = false,
            Topmost = true,
            Content = pane,
            Cursor = Cursors.Cross,
            Title = "Drag to select · Esc to cancel"
        };
        var hwnd = new System.Windows.Interop.WindowInteropHelper(layer).EnsureHandle();
        var scale = System.Windows.Interop.HwndSource.FromHwnd(hwnd).CompositionTarget.TransformFromDevice;
        layer.Left = screen.Left * scale.M11;
        layer.Top = screen.Top * scale.M22;
        layer.Width = screen.Width * scale.M11;
        layer.Height = screen.Height * scale.M22;
        var box = new Border
        {
            BorderBrush = Brushes.DeepSkyBlue,
            BorderThickness = new Thickness(2),
            Background = new SolidColorBrush(Color.FromArgb(32, 40, 120, 255))
        };
        pane.Children.Add(box);
        var start = new Point();
        BitmapSource selected = null;
        layer.KeyDown += (s, e) => { if (e.Key == Key.Escape) layer.Close(); };
        pane.MouseLeftButtonDown += (s, e) => { start = e.GetPosition(pane); pane.CaptureMouse(); };
        pane.MouseMove += (s, e) =>
        {
            if (!pane.IsMouseCaptured) return;
            var r = new Rect(start, e.GetPosition(pane));
            Canvas.SetLeft(box, r.Left); Canvas.SetTop(box, r.Top);
            box.Width = r.Width; box.Height = r.Height;
        };
        pane.MouseLeftButtonUp += (s, e) =>
        {
            if (!pane.IsMouseCaptured) return;
            pane.ReleaseMouseCapture();
            var r = Rect.Intersect(new Rect(start, e.GetPosition(pane)), new Rect(pane.RenderSize));
            if (r.Width >= 3 && r.Height >= 3)
            {
                double x = screen.Width / pane.ActualWidth, y = screen.Height / pane.ActualHeight;
                selected = new CroppedBitmap(frame, new Int32Rect((int)(r.X * x), (int)(r.Y * y), (int)(r.Width * x), (int)(r.Height * y)));
            }
            layer.Close();
        };
        layer.ShowDialog();
        return selected;
    }

    public static string Encode(BitmapSource image)
    {
        double scale = Math.Min(1, 1920.0 / Math.Max(image.PixelWidth, image.PixelHeight));
        if (scale < 1) image = new TransformedBitmap(image, new ScaleTransform(scale, scale));
        var png = new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(image));
        using (var stream = new MemoryStream())
        {
            png.Save(stream);
            return Convert.ToBase64String(stream.ToArray());
        }
    }
}
