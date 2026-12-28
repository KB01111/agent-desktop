using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;

class Launcher
{
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static readonly Dictionary<string, string> Providers = new Dictionary<string, string> {
        {"openai","https://api.openai.com/v1"}, {"anthropic","https://api.anthropic.com/v1"},
        {"gemini","https://generativelanguage.googleapis.com/v1beta"},
        {"openrouter","https://openrouter.ai/api/v1"}, {"openai-compatible",""}
    };
    public class Profile { public string vendor, model, url, key; }
    public class Card { public string title { get; set; } public string body { get; set; } public string url { get; set; } }
    public class Reply
    {
        public bool show { get; set; }
        public int id { get; set; }
        public string error { get; set; }
        public string text { get; set; }
        public Card[] cards { get; set; }
    }
    readonly Window panel;
    readonly TextBox question;
    readonly ComboBox vendor;
    readonly PasswordBox secret;
    readonly TextBox endpoint, model;
    readonly string file;
    readonly IntPtr handle;
    IntPtr target;
    Profile account;
    int request;
    string mode = "Gemini", context;
    BitmapSource image;
    bool busy, selecting, returnAfterAnswer;
    T Get<T>(string name) where T : FrameworkElement { return (T)panel.FindName(name); }
    Button Btn(string name) { return Get<Button>(name); }
    void Click(string name, Action action) { Btn(name).Click += (s, e) => action(); }
    void Visible(string name, bool value) { Get<FrameworkElement>(name).Visibility = value ? Visibility.Visible : Visibility.Collapsed; }
    void Notice(string text) { Get<TextBlock>("Notice").Text = text; Visible("Notice", !String.IsNullOrEmpty(text)); }
    static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = 32000000 }; }
    static void Write(object obj) { Console.WriteLine(Json().Serialize(obj)); Console.Out.Flush(); }

    [STAThread]
    static void Main(string[] args)
    {
        SetProcessDPIAware();
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)));
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        var launcher = new Launcher(args[0]);
        var reader = new Thread(launcher.Read) { IsBackground = true };
        reader.Start();
        app.Run();
        UnregisterHotKey(launcher.handle, 1);
    }
    void Read()
    {
        using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
        {
            string line;
            while ((line = input.ReadLine()) != null)
            {
                var reply = Json().Deserialize<Reply>(line);
                panel.Dispatcher.Invoke(new Action(() => Receive(reply)));
            }
        }
        panel.Dispatcher.BeginInvoke(new Action(() => Application.Current.Shutdown()));
    }

    Launcher(string directory)
    {
        file = Path.Combine(directory, "quick-provider.bin");
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Launcher.xaml"))
            panel = (Window)XamlReader.Load(stream);
        question = Get<TextBox>("Question");
        vendor = Get<ComboBox>("Vendor");
        secret = Get<PasswordBox>("Secret");
        endpoint = Get<TextBox>("Endpoint");
        model = Get<TextBox>("Model");
        vendor.ItemsSource = Providers.Keys;
        vendor.SelectionChanged += (s, e) =>
        {
            var name = (string)vendor.SelectedItem;
            endpoint.Text = Providers[name]; endpoint.IsReadOnly = endpoint.Text.Length > 0;
            model.Clear(); secret.Clear();
        };
        if (File.Exists(file)) try
            {
                var data = ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser);
                account = Json().Deserialize<Profile>(Encoding.UTF8.GetString(data));
            }
            catch { Notice("Could not unlock your provider. Save it again in settings."); }
        handle = new WindowInteropHelper(panel).EnsureHandle();
        HwndSource.FromHwnd(handle).AddHook(Hotkey);
        Get<TextBlock>("Shortcut").Text = RegisterHotKey(handle, 1, 0x4001, 0x20) ? "Alt + Space" :
            RegisterHotKey(handle, 1, 0x4003, 0x20) ? "Ctrl + Alt + Space" : "Shortcut busy";
        Get<Grid>("Header").MouseLeftButtonDown += (s, e) => { if (e.LeftButton == MouseButtonState.Pressed) panel.DragMove(); };
        panel.PreviewKeyDown += (s, e) =>
        {
            if (e.Key == Key.Escape)
            {
                e.Handled = true;
                if (busy) Cancel(); else if (Get<StackPanel>("Settings").IsVisible) Settings(false); else Hide();
            }
        };
        panel.Closing += (s, e) => { if (!panel.Dispatcher.HasShutdownStarted) { e.Cancel = true; Reset(); Hide(); } };
        question.TextChanged += (s, e) => Refresh();
        question.PreviewKeyDown += (s, e) =>
        {
            if (e.Key == Key.Enter && Keyboard.Modifiers == ModifierKeys.None) { e.Handled = true; if (!busy) Ask(); }
        };
        Click("Dismiss", () => { Reset(); Hide(); });
        Click("Minimize", Hide);
        Click("NewChat", Reset);
        Click("Configure", () => Settings(true));
        Click("Back", () => Settings(false));
        Click("Save", Save);
        Click("Forget", () =>
        {
            try { File.Delete(file); account = null; Reset(); Notice("Provider removed."); }
            catch { Notice("Could not remove the saved provider."); }
        });
        Click("Send", () => { if (busy) Cancel(); else if (question.Text.Trim().Length == 0) Attach("Area"); else Ask(); });
        Click("Share", () => Menu("Share", new[] { "Window", "Screen", "Area" }, Attach));
        Click("Add", () => Menu("Add", new[] { "Image file", "Windows MCP" }, Attach));
        Click("Attachment", () => { Detach(); Notice(null); question.Focus(); });
        Click("Mode", () => Menu("Mode", new[] { "Gemini", "Search", "Pi", "Preview", "Live" }, Choose));
        Refresh();
    }

    IntPtr Hotkey(IntPtr hwnd, int msg, IntPtr w, IntPtr l, ref bool handled)
    {
        if (msg == 0x312 && w.ToInt32() == 1 && !selecting)
        {
            handled = true;
            if (panel.IsVisible && panel.IsActive) Hide(); else Show();
        }
        return IntPtr.Zero;
    }
    void Show()
    {
        if (selecting) return;
        returnAfterAnswer = false;
        if (!panel.IsVisible)
        {
            target = Capture.GetForegroundWindow();
            var work = System.Windows.Forms.Screen.FromHandle(target).WorkingArea;
            var scale = HwndSource.FromHwnd(handle).CompositionTarget.TransformFromDevice;
            panel.Width = Math.Min(618, work.Width * scale.M11);
            panel.Left = (work.Left + work.Width / 2) * scale.M11 - panel.Width / 2;
            panel.Top = work.Top * scale.M22 + Math.Max(0, Math.Min(120, work.Height * scale.M22 - 650));
            Get<ScrollViewer>("Answers").MaxHeight = Math.Max(90, Math.Min(326, work.Height * scale.M22 - 350));
        }
        panel.Show(); panel.Activate(); SetForegroundWindow(handle);
        question.Focus(); Keyboard.Focus(question);
    }
    void Hide()
    {
        if (Get<StackPanel>("Settings").IsVisible) Settings(false);
        if (context != null) Notice(null);
        Detach();
        panel.Hide();
    }
    void Settings(bool open)
    {
        secret.Clear();
        if (open)
        {
            vendor.SelectedItem = account == null ? "openai" : account.vendor;
            endpoint.Text = account == null ? Providers["openai"] : account.url;
            model.Text = account == null ? "" : account.model;
        }
        Visible("Settings", open); Visible("Composer", !open);
        Visible("Answers", !open && Get<StackPanel>("Messages").Children.Count > 0);
        Notice(null);
        if (!open) question.Focus();
    }
    void Save()
    {
        string url = endpoint.Text.Trim().TrimEnd('/');
        string key = secret.Password.Trim();
        if (key == "" && account != null && account.url == url && account.vendor == (string)vendor.SelectedItem) key = account.key;
        Uri uri;
        if (!Uri.TryCreate(url, UriKind.Absolute, out uri) ||
           !(uri.Scheme == "https" || (uri.Scheme == "http" && (uri.Host == "localhost" || uri.Host == "127.0.0.1" || uri.Host == "[::1]"))) ||
           uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "" ||
           !System.Text.RegularExpressions.Regex.IsMatch(model.Text.Trim(), @"^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,180}$") ||
           !System.Text.RegularExpressions.Regex.IsMatch(key, @"^[!-~]{1,4096}$"))
        {
            Notice("Enter a valid model, key and HTTPS endpoint. HTTP is allowed on localhost."); return;
        }
        try
        {
            var next = new Profile { vendor = (string)vendor.SelectedItem, model = model.Text.Trim(), url = url, key = key };
            var bytes = Encoding.UTF8.GetBytes(Json().Serialize(next));
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllBytes(file, ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser));
            account = next;
            Settings(false);
            if (mode == "Gemini" || mode == "Search") Choose("Pi"); else Choose(mode);
        }
        catch { Notice("Windows could not save this provider."); }
    }
    void Menu(string name, string[] items, Action<string> select)
    {
        var menu = new ContextMenu { PlacementTarget = Btn(name), Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom };
        foreach (string value in items)
        {
            var item = new MenuItem { Header = Label(value), Padding = new Thickness(10, 6, 14, 6) };
            item.Click += (s, e) => select(value);
            menu.Items.Add(item);
        }
        menu.IsOpen = true;
    }
    string Label(string item)
    {
        switch (item)
        {
            case "Window": return "Previous window";
            case "Screen": return "Entire display";
            case "Area": return "Select an area";
            case "Search": return "Search · Gemini + web";
            case "Gemini": return "Gemini · Google account";
            case "Pi": return "Pi agent · API key";
            case "Preview": return "Freefall · dry run";
            case "Live": return "Freefall · live control";
            case "Windows MCP": return "Windows MCP · window titles and UI text";
            default: return item;
        }
    }
    void Choose(string value)
    {
        Reset(); mode = value; Btn("Mode").Content = value + "  ▾";
        if (value == "Search") Notice("Sends the query to Wikipedia or configured Tavily, then to Gemini.");
        if (value != "Gemini" && value != "Search")
        {
            if (account == null) Settings(true);
            else Notice(Label(value) + "   ·   " + account.model + "   ·   " + new Uri(account.url).Host);
        }
        Refresh();
    }
    void Refresh()
    {
        bool empty = question.Text.Trim().Length == 0;
        Visible("Hint", question.Text.Length == 0);
        Get<TextBlock>("Hint").Text = mode == "Search" ? "Search the web" : mode == "Live" || mode == "Preview" ? "Describe a computer task" :
            Get<StackPanel>("Messages").Children.Count == 0 ? "Ask anything" : "Ask a follow-up";
        Btn("Send").Content = busy ? "\uE71A" : empty ? "\uE722" : "\uE898";
        string title = busy ? "Stop" : empty ? "Select an area" : "Send";
        Btn("Send").ToolTip = title;
        AutomationProperties.SetName(Btn("Send"), title);
        Btn("Send").IsEnabled = busy || !empty || mode == "Gemini";
        foreach (string name in new[] { "Share", "Add" }) { Visible(name, mode == "Gemini"); Btn(name).IsEnabled = !busy; }
        foreach (string name in new[] { "Mode", "Configure" }) Btn(name).IsEnabled = !busy;
        question.IsReadOnly = busy;
    }

    void Attach(string kind)
    {
        if (busy || mode != "Gemini") return;
        Detach();
        selecting = true;
        try
        {
            if (kind == "Image file")
            {
                var open = new Microsoft.Win32.OpenFileDialog { Filter = "Images|*.png;*.jpg;*.jpeg;*.bmp" };
                if (open.ShowDialog(panel) != true) return;
                using (var stream = File.OpenRead(open.FileName))
                {
                    if (stream.Length > 16000000) throw new InvalidOperationException();
                    var bitmap = new BitmapImage();
                    bitmap.BeginInit(); bitmap.CacheOption = BitmapCacheOption.OnLoad;
                    bitmap.DecodePixelWidth = 1600; bitmap.StreamSource = stream; bitmap.EndInit();
                    image = bitmap;
                }
            }
            else if (kind != "Windows MCP")
            {
                panel.Hide();
                image = Capture.Read(kind, target);
                if (image == null) return;
            }
            context = kind;
            var chip = new StackPanel { Orientation = Orientation.Horizontal };
            if (image != null)
            {
                chip.Children.Add(new Image { Source = image, Height = 35, MaxWidth = 85, Margin = new Thickness(0, 0, 8, 0) });
                Btn("Attachment").ToolTip = new Image { Source = image, MaxWidth = 440, MaxHeight = 280 };
            }
            else Btn("Attachment").ToolTip = "Reads visible UI text when sent. Click to remove.";
            chip.Children.Add(new TextBlock { Text = Label(kind) + "    ×", VerticalAlignment = VerticalAlignment.Center });
            Btn("Attachment").Content = chip; Visible("Attachment", true);
            Notice("Shared with Gemini once when you send. Click the attachment to remove.");
        }
        catch { Detach(); Notice("Capture failed. Try selecting an area."); }
        finally { selecting = false; panel.Show(); panel.Activate(); question.Focus(); }
    }
    void Detach()
    {
        image = null; context = null; Btn("Attachment").Content = null; Btn("Attachment").ToolTip = null;
        Visible("Attachment", false);
    }
    void Cancel()
    {
        Write(new { mode = "Cancel" }); request++; busy = false; Refresh(); Notice("Stopped.");
    }
    void Reset()
    {
        Write(new { mode = "Reset" }); request++; busy = false;
        Get<StackPanel>("Messages").Children.Clear(); Settings(false);
        question.Clear(); Detach(); Refresh();
    }
    void Ask()
    {
        string text = question.Text.Trim();
        if (text == "" || busy) return;
        bool personal = mode != "Search" && mode != "Gemini";
        if (personal && account == null) { Settings(true); return; }
        if (mode == "Preview" || mode == "Live")
        {
            string warning = mode == "Live" ? "Allow mouse and keyboard control? Press Esc twice to stop." : "Preview only. No mouse or keyboard input.";
            if (MessageBox.Show(panel, warning + "\n\nScreenshots will go to " + account.url + " (" + account.model + "). API charges may apply.\n\n" + text,
                "Freefall", MessageBoxButton.OKCancel, MessageBoxImage.Warning, MessageBoxResult.Cancel) != MessageBoxResult.OK) return;
        }
        try
        {
            Write(new
            {
                id = ++request,
                mode = mode,
                text = text,
                context = context,
                image = image == null ? null : Capture.Encode(image),
                profile = personal ? account : null
            });
        }
        catch { Notice("Unable to send. Try a smaller selection."); return; }
        busy = true;
        returnAfterAnswer = mode == "Live" || mode == "Preview" || context == "Windows MCP";
        if (returnAfterAnswer) panel.Hide();
        Detach(); Refresh(); Notice(mode == "Live" ? "Freefall running · Esc twice to stop" : mode + " working…");
    }
    void Receive(Reply reply)
    {
        if (reply.show) { Show(); return; }
        if (reply.id != request || !busy) return;
        busy = false;
        if (returnAfterAnswer) Show();
        if (!String.IsNullOrEmpty(reply.error)) { Notice(reply.error); Refresh(); return; }
        Notice(null);
        var list = Get<StackPanel>("Messages");
        var prompt = new TextBlock { Text = question.Text, TextWrapping = TextWrapping.Wrap, FontSize = 15 };
        list.Children.Add(new Border
        {
            Child = prompt,
            CornerRadius = new CornerRadius(14, 4, 14, 14),
            Background = new SolidColorBrush(Color.FromRgb(232, 237, 243)),
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(56, 8, 0, 10),
            Padding = new Thickness(14, 9, 14, 9)
        });
        list.Children.Add(Paragraph(reply.text));
        if (reply.cards != null) foreach (var card in reply.cards)
        {
            Uri uri;
            if (!Uri.TryCreate(card.url, UriKind.Absolute, out uri) || uri.Scheme != "https" || uri.UserInfo != "") continue;
            var content = new StackPanel();
            content.Children.Add(new TextBlock { Text = card.title, FontSize = 16, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap });
            content.Children.Add(Paragraph(card.body));
            var link = new Button { Content = uri.Host + "  ↗", ToolTip = uri.AbsoluteUri, Foreground = Brushes.RoyalBlue, HorizontalAlignment = HorizontalAlignment.Left };
            link.Click += (s, e) =>
            {
                try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
                catch { Notice("Could not open this link."); }
            };
            content.Children.Add(link);
            list.Children.Add(new Border
            {
                Child = content,
                CornerRadius = new CornerRadius(14),
                BorderThickness = new Thickness(1),
                BorderBrush = Brushes.Gainsboro,
                Padding = new Thickness(12),
                Margin = new Thickness(0, 4, 0, 4)
            });
        }
        while (list.Children.Count > 42) list.Children.RemoveAt(0);
        Visible("Answers", true); question.Clear(); Refresh();
        var scroll = Get<ScrollViewer>("Answers"); scroll.UpdateLayout(); prompt.BringIntoView();
        if (panel.IsActive) question.Focus();
    }
    TextBox Paragraph(string text)
    {
        return new TextBox
        {
            Text = text,
            IsReadOnly = true,
            FontSize = 16,
            Background = Brushes.Transparent,
            BorderThickness = new Thickness(0),
            Padding = new Thickness(0, 6, 0, 9),
            TextWrapping = TextWrapping.Wrap,
            IsReadOnlyCaretVisible = false
        };
    }
}
