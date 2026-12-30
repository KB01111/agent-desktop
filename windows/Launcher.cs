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
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;

partial class Launcher : System.Windows.Forms.IWin32Window
{
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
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
        public int approval { get; set; }
        public string kind { get; set; }
        public string message { get; set; }
        public int id { get; set; }
        public string error { get; set; }
        public string text { get; set; }
        public string delta { get; set; }
        public Card[] cards { get; set; }
    }
    readonly Window panel;
    readonly TextBox question;
    readonly ComboBox vendor;
    readonly PasswordBox secret;
    readonly TextBox endpoint, model;
    readonly string file;
    readonly IntPtr handle;
    IntPtr System.Windows.Forms.IWin32Window.Handle { get { return handle; } }
    bool prompting;
    System.Windows.Threading.DispatcherTimer approvalClose;
    IntPtr target;
    public class Profiles
    {
        public List<Profile> saved = new List<Profile>();
        public int active = -1, vision = -1;
        public Profile At(int i) { return i < 0 ? null : saved[i]; }
    }
    Profiles profiles = new Profiles();
    int editing, vision;
    Profile account { get { return profiles.At(profiles.active); } }
    bool Direct { get { return mode == "Live" || mode == "Preview"; } }
    Profile Destination { get { return Direct && profiles.vision >= 0 ? profiles.At(profiles.vision) : account; } }
    int request;
    string mode = "Gemini", context;
    BitmapSource image;
    string autoFile, encoded;
    bool autoWindow, capturing;
    int captureVersion;
    readonly HashSet<IntPtr> captureWorkers = new HashSet<IntPtr>();
    readonly System.Windows.Threading.DispatcherTimer captureTimeout =
        new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(4) };
    bool busy, selecting, returnAfterAnswer;
    bool pinned;
    TextBox partialAnswer;
    Control invalidField;
    System.Windows.Forms.NotifyIcon tray;
    static System.Diagnostics.Process host;
    static volatile bool exiting;
    static StreamReader input;
    static StreamWriter output;
    T Get<T>(string name) where T : FrameworkElement { return (T)panel.FindName(name); }
    Button Btn(string name) { return Get<Button>(name); }
    void Click(string name, Action action) { Btn(name).Click += (s, e) => action(); }
    void Visible(string name, bool value) { Get<FrameworkElement>(name).Visibility = value ? Visibility.Visible : Visibility.Collapsed; }
    void Announce(FrameworkElement element)
    {
        if (!element.IsVisible || !AutomationPeer.ListenerExists(AutomationEvents.LiveRegionChanged)) return;
        var peer = UIElementAutomationPeer.CreatePeerForElement(element);
        if (peer != null) peer.RaiseAutomationEvent(AutomationEvents.LiveRegionChanged);
    }
    void Notice(string text)
    {
        var notice = Get<TextBlock>("Notice");
        invalidField = null;
        notice.Foreground = (Brush)panel.Resources["Accent"];
        notice.Text = text;
        Visible("Notice", !String.IsNullOrEmpty(text));
        Announce(notice);
    }
    void Invalid(Control field, string message)
    {
        Notice(message);
        invalidField = field;
        Get<TextBlock>("Notice").Foreground = (Brush)panel.Resources["Warning"];
        field.BringIntoView();
        field.Focus();
    }
    static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = 32000000 }; }
    static void Write(object obj)
    {
        try { output.WriteLine(Json().Serialize(obj)); output.Flush(); }
        catch (IOException) { Application.Current.Shutdown(); }
    }

    static void StartHost()
    {
        string node = null;
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string path = dir.Trim().Trim('"');
            if (path.Length < 3 || path[1] != ':' || path[2] != '\\') continue;
            var candidate = Path.Combine(path, "node.exe");
            if (File.Exists(candidate)) { node = candidate; break; }
        }
        if (node == null) throw new FileNotFoundException();
        var start = new System.Diagnostics.ProcessStartInfo(node, "standalone.cjs")
        {
            WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory,
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true,
            StandardOutputEncoding = new UTF8Encoding(false)
        };
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        host = System.Diagnostics.Process.Start(start);
        input = host.StandardOutput;
        output = new StreamWriter(host.StandardInput.BaseStream, new UTF8Encoding(false));
    }

    [STAThread]
    static void Main(string[] args)
    {
        // Legacy Framework adorner rendering paints over the glyphs and ignores SelectionTextBrush.
        AppContext.SetSwitch("Switch.System.Windows.Controls.Text.UseAdornerForTextboxSelectionRendering", false);
        SetProcessDPIAware();
        EventWaitHandle reopen = null;
        if (args.Length == 0)
        {
            bool first;
            string scope = Environment.GetEnvironmentVariable("LOCALAPPDATA").ToUpperInvariant();
            reopen = new EventWaitHandle(false, EventResetMode.AutoReset,
                @"Local\HeliosQuickQuestion-" + scope.GetHashCode().ToString("X"), out first);
            if (!first) { reopen.Set(); reopen.Dispose(); return; }
            try { StartHost(); }
            catch { MessageBox.Show("Install Node.js 24 and keep Quick Question beside standalone.cjs.", "Quick Question"); return; }
        }
        else
        {
            input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
            output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        }
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        var launcher = new Launcher(host == null ? args[0] :
            Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "AgentDesktop", "QuickQuestion"));
        RegisteredWaitHandle activation = null;
        if (reopen != null)
        {
            activation = ThreadPool.RegisterWaitForSingleObject(reopen,
                (s, elapsed) => app.Dispatcher.BeginInvoke(new Action(launcher.ActivateLauncher)), null, Timeout.Infinite, false);
            launcher.CreateTray();
        }
        var reader = new Thread(launcher.Read) { IsBackground = true };
        reader.Start();
        app.Run();
        UnregisterHotKey(launcher.handle, 1);
        if (host != null)
        {
            activation.Unregister(null);
            reopen.Dispose();
            launcher.tray.Dispose();
            output.Close();
            if (!host.WaitForExit(3500)) host.Kill();
            host.Dispose();
        }
    }
    void CreateTray()
    {
        var menu = new System.Windows.Forms.ContextMenu();
        menu.MenuItems.Add("Open Quick Question", (s, e) => ActivateLauncher());
        menu.MenuItems.Add("Quit", (s, e) => Dismiss());
        tray = new System.Windows.Forms.NotifyIcon {
            Text = "Helios · Quick Question", Icon = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location),
            ContextMenu = menu, Visible = true
        };
        tray.MouseClick += (s, e) => { if (e.Button == System.Windows.Forms.MouseButtons.Left) ActivateLauncher(); };
        Application.Current.Exit += (s, e) => { tray.Visible = false; tray.Icon.Dispose(); menu.Dispose(); };
    }
    void Read()
    {
        try
        {
            string line;
            while (!exiting && (line = input.ReadLine()) != null)
            {
                var reply = Json().Deserialize<Reply>(line);
                // Native dialogs pump the UI queue. Keep reading the pipe so a
                // timeout or EOF can close a prompt while it is still open.
                panel.Dispatcher.BeginInvoke(new Action(() => Receive(reply)));
            }
        }
        catch (IOException) { }
        catch (OperationCanceledException) { }
        if (exiting) return;
        panel.Dispatcher.BeginInvoke(new Action(() => {
            if (exiting) return;
            exiting = true;
            if (prompting) CloseApproval();
            else HostStopped();
        }));
    }

    void HostStopped()
    {
        if (host != null) MessageBox.Show(panel, "Quick Question stopped. Check Node.js 24 and the companion files.", "Quick Question");
        Application.Current.Shutdown();
    }

    void CloseApproval()
    {
        if (!prompting || approvalClose != null) return;
        // The owner can be disabled before the shell finishes creating the
        // folder picker. Retry only until this particular modal call returns.
        approvalClose = new System.Windows.Threading.DispatcherTimer();
        approvalClose.Interval = TimeSpan.FromMilliseconds(100);
        approvalClose.Tick += (s, e) => CloseOwnedPopup();
        approvalClose.Start();
        CloseOwnedPopup();
    }
    void CloseOwnedPopup()
    {
        if (!prompting) return;
        const uint WM_CLOSE = 0x10;
        var popup = FindOwnedPopup();
        if (popup != IntPtr.Zero)
            PostMessage(popup, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
    }
    IntPtr FindOwnedPopup()
    {
        const uint GW_ENABLEDPOPUP = 6, GW_OWNER = 4;
        var popup = GetWindow(handle, GW_ENABLEDPOPUP);
        return popup != IntPtr.Zero && popup != handle && GetWindow(popup, GW_OWNER) == handle ? popup : IntPtr.Zero;
    }
    void EndPrompt()
    {
        prompting = false;
        if (approvalClose != null) { approvalClose.Stop(); approvalClose = null; }
        if (exiting) HostStopped();
    }

    Launcher(string directory)
    {
        autoFile = Path.Combine(directory, "auto-window.enabled");
        autoWindow = File.Exists(autoFile);
        captureTimeout.Tick += (s, e) => CaptureFailed();
        file = Path.Combine(directory, "quick-provider.bin");
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Launcher.xaml"))
            panel = (Window)XamlReader.Load(stream);
        question = Get<TextBox>("Question");
        vendor = Get<ComboBox>("Vendor");
        secret = Get<PasswordBox>("Secret");
        endpoint = Get<TextBox>("Endpoint");
        model = Get<TextBox>("Model");
        endpoint.TextChanged += (s, e) => { if (invalidField == endpoint) Notice(null); };
        model.TextChanged += (s, e) => { if (invalidField == model) Notice(null); };
        secret.PasswordChanged += (s, e) => { if (invalidField == secret) Notice(null); };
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
                string json = Encoding.UTF8.GetString(data);
                var loaded = Json().Deserialize<Profiles>(json);
                if (loaded.saved.Count == 0)
                {
                    loaded.saved.Add(Json().Deserialize<Profile>(json));
                    loaded.active = 0;
                }
                profiles = loaded;
            }
            catch { Notice("Could not unlock your provider. Save it again in settings."); }
        handle = new WindowInteropHelper(panel).EnsureHandle();
        HwndSource.FromHwnd(handle).AddHook(Hotkey);
        Get<TextBlock>("Shortcut").Text = RegisterHotKey(handle, 1, 0x4001, 0x20) ? "Alt + Space" :
            RegisterHotKey(handle, 1, 0x4003, 0x20) ? "Ctrl + Alt + Space" : "Shortcut busy";
        Get<Grid>("Header").MouseLeftButtonDown += (s, e) => { if (e.LeftButton == MouseButtonState.Pressed) panel.DragMove(); };
        panel.SizeChanged += (s, e) => {
            if (!panel.IsVisible || !e.HeightChanged) return;
            var work = System.Windows.Forms.Screen.FromHandle(handle).WorkingArea;
            var scale = HwndSource.FromHwnd(handle).CompositionTarget.TransformFromDevice;
            panel.Top = Math.Max(work.Top * scale.M22, Math.Min(panel.Top, work.Bottom * scale.M22 - e.NewSize.Height));
        };
        panel.Deactivated += (s, e) => panel.Dispatcher.BeginInvoke(new Action(() => {
            if (!panel.IsActive && panel.IsVisible && !pinned && !prompting && !selecting && !busy &&
                !Get<StackPanel>("Settings").IsVisible && !exiting) Hide(false);
        }));
        panel.PreviewKeyDown += (s, e) =>
        {
            if (e.Key == Key.Escape)
            {
                e.Handled = true;
                if (busy) Cancel(); else if (Local) ToggleLocal(); else if (Get<StackPanel>("Settings").IsVisible) Settings(false); else Hide();
            }
            else if (!busy && Keyboard.Modifiers == ModifierKeys.Control && !Get<StackPanel>("Settings").IsVisible)
            {
                if (e.Key == Key.K) { e.Handled = true; ToggleLocal(); }
                if (e.Key == Key.N) { e.Handled = true; Reset(); }
            }
        };
        panel.Closing += (s, e) => { if (!exiting && !panel.Dispatcher.HasShutdownStarted) { e.Cancel = true; Dismiss(); } };
        question.TextChanged += (s, e) => Refresh();
        question.PreviewKeyDown += (s, e) =>
        {
            if (Local && (e.Key == Key.Up || e.Key == Key.Down))
            {
                e.Handled = true; SelectMatch(selected + (e.Key == Key.Up ? -1 : 1));
            }
            if (e.Key == Key.Enter && Keyboard.Modifiers == ModifierKeys.None) { e.Handled = true; if (!busy && !e.IsRepeat) Ask(); }
            if (e.Key == Key.V && Keyboard.Modifiers == ModifierKeys.Control && CanAttach && !busy)
            {
                try { if (Clipboard.ContainsImage() && !Clipboard.ContainsText()) { e.Handled = true; Attach("Clipboard image"); } }
                catch (ExternalException) { Notice("Clipboard busy. Try pasting again."); }
            }
        };
        UpdateAutoLabel();
        Click("Dismiss", Dismiss);
        Click("Minimize", () => Hide());
        Click("Pin", () => {
            pinned = !pinned;
            var pin = Btn("Pin");
            pin.Content = pinned ? "\uE77A" : "\uE718";
            pin.Background = pinned ? (Brush)panel.Resources["Surface"] : Brushes.Transparent;
            pin.ToolTip = pinned ? "Hide when switching apps" : "Keep open when switching apps";
            AutomationProperties.SetName(pin, (string)pin.ToolTip);
            question.Focus();
        });
        Click("Local", ToggleLocal);
        Click("NewChat", Reset);
        Click("Configure", () => Settings(!Get<StackPanel>("Settings").IsVisible));
        Click("Back", () => Settings(false));
        Click("Save", Save);
        Click("Saved", () => ProfileMenu(false));
        Click("Vision", () => ProfileMenu(true));
        Click("Forget", Forget);
        Click("Send", () => { if (busy) Cancel(); else if (!Local && question.Text.Trim().Length == 0) Attach("Area"); else Ask(); });
        Click("Share", () => Menu("Share", new[] { "Window", "Screen", "Area", "Auto" }, value => {
            if (value == "Auto") ToggleAuto(); else Attach(value);
        }));
        Click("Add", () => Menu("Add", new[] { "Image file", "Windows MCP" }, Attach));
        Click("Attachment", () => { Detach(); Notice(null); question.Focus(); });
        Click("Mode", () => {
            if (Local) ToggleLocal();
            else Menu("Mode", new[] { "Gemini", "API key", "Search", "Pi", "Preview", "Live" }, value => {
                if (value != mode) Choose(value);
                else question.Focus();
            });
        });
        Refresh();
    }

    IntPtr Hotkey(IntPtr hwnd, int msg, IntPtr w, IntPtr l, ref bool handled)
    {
        if (msg == 0x312 && w.ToInt32() == 1 && !selecting && !prompting)
        {
            handled = true;
            if (panel.IsVisible && panel.IsActive) Hide(); else Show();
        }
        return IntPtr.Zero;
    }
    void ActivateLauncher()
    {
        if (!prompting) { Show(); return; }
        var popup = FindOwnedPopup();
        if (popup != IntPtr.Zero) SetForegroundWindow(popup);
    }
    void Show(bool summon = true)
    {
        if (selecting || prompting) return;
        returnAfterAnswer = false;
        bool opening = !panel.IsVisible || !panel.IsActive;
        if (opening)
        {
            var foreground = Capture.GetForegroundWindow();
            if (foreground != handle) target = foreground;
            else if (summon) target = IntPtr.Zero;
            var work = System.Windows.Forms.Screen.FromHandle(target).WorkingArea;
            var scale = HwndSource.FromHwnd(handle).CompositionTarget.TransformFromDevice;
            panel.Width = Math.Min(618, work.Width * scale.M11);
            panel.Left = (work.Left + work.Width / 2) * scale.M11 - panel.Width / 2;
            double offset = Math.Max(0, Math.Min(120, work.Height * scale.M22 - 650));
            panel.Top = work.Top * scale.M22 + offset;
            panel.MaxHeight = work.Height * scale.M22 - offset;
            Visible("ShortcutBadge", panel.Width >= 430);
            Visible("ShareLabel", panel.Width >= 505);
            Visible("LocalLabel", panel.Width >= 580);
            Visible("ActionLabel", panel.Width >= 445);
        }
        panel.Show(); panel.Activate(); SetForegroundWindow(handle);
        if (!Get<StackPanel>("Settings").IsVisible) { question.Focus(); Keyboard.Focus(question); }
        if (summon && opening && autoWindow && !busy && !capturing && context == null &&
            CanAttach && !Get<StackPanel>("Settings").IsVisible)
            CaptureWindow();
    }
    void Dismiss()
    {
        Reset();
        if (host == null) { Hide(); return; }
        exiting = true;
        Application.Current.Shutdown();
    }
    void Hide(bool restore = true)
    {
        bool active = panel.IsActive;
        if (Local) ToggleLocal();
        if (Get<StackPanel>("Settings").IsVisible) Settings(false);
        if (context != null) Notice(null);
        Detach();
        panel.Hide();
        if (restore && active && target != IntPtr.Zero && target != handle) SetForegroundWindow(target);
    }
    string Caption(int index)
    {
        var p = profiles.At(index);
        return p.vendor + " · " + p.model + " · " + p.url;
    }
    void ShowSelection(string button, string title, string value)
    {
        Get<TextBlock>(button + "Label").Text = value;
        AutomationProperties.SetName(Btn(button), title + " · " + value);
    }
    void SelectVision(int index)
    {
        vision = index;
        ShowSelection("Vision", "Freefall", index < 0 ? "Use chat profile" : Caption(index));
    }
    void Edit(int index)
    {
        editing = index;
        var p = profiles.At(index);
        ShowSelection("Saved", "Chat profile", p == null ? "New profile" : Caption(index));
        Visible("Forget", p != null);
        vendor.SelectedItem = p == null ? "openai" : p.vendor;
        endpoint.Text = p == null ? Providers["openai"] : p.url;
        model.Text = p == null ? "" : p.model;
        secret.Clear();
    }
    void ProfileMenu(bool desktop)
    {
        var names = new List<string> { desktop ? "Use chat profile" : "New profile" };
        for (int i = 0; i < profiles.saved.Count; i++) names.Add(Caption(i));
        Menu(desktop ? "Vision" : "Saved", names.ToArray(), name =>
        {
            int index = names.IndexOf(name) - 1;
            if (desktop) SelectVision(index); else Edit(index);
        });
    }
    void Persist(Profiles next)
    {
        if (next.saved.Count == 0) File.Delete(file);
        else
        {
            var bytes = Encoding.UTF8.GetBytes(Json().Serialize(next));
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            string temp = file + ".tmp";
            File.WriteAllBytes(temp, ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser));
            if (File.Exists(file)) File.Replace(temp, file, null); else File.Move(temp, file);
        }
        profiles = next;
    }
    void Forget()
    {
        if (editing < 0) return;
        try
        {
            var next = new Profiles { saved = new List<Profile>(profiles.saved) };
            next.saved.RemoveAt(editing);
            next.active = profiles.active == editing ? -1 : profiles.active > editing ? profiles.active - 1 : profiles.active;
            next.vision = profiles.vision == editing ? -1 : profiles.vision > editing ? profiles.vision - 1 : profiles.vision;
            Persist(next);
            Reset(); Settings(true); Notice("Profile removed. Check your chat and Freefall selections.");
        }
        catch { Notice("Could not remove the saved provider."); }
    }
    void Settings(bool open)
    {
        secret.Clear();
        if (open)
        {
            if (capturing) Detach();
            Edit(profiles.active);
            SelectVision(profiles.vision);
        }
        Visible("SettingsScroll", open); Visible("Composer", !open);
        Btn("Configure").Background = open ? (Brush)panel.Resources["Selection"] : Brushes.Transparent;
        Btn("Configure").ToolTip = open ? "Close provider settings (Esc)" : "API provider settings";
        AutomationProperties.SetName(Btn("Configure"), (string)Btn("Configure").ToolTip);
        if (open)
        {
            Get<ScrollViewer>("SettingsScroll").ScrollToTop();
            Btn("Saved").Focus();
        }
        Visible("Answers", !open && Get<StackPanel>("Messages").Children.Count > 0);
        Notice(null);
        if (!open) question.Focus();
    }
    void Save()
    {
        string url = endpoint.Text.Trim().TrimEnd('/');
        string key = secret.Password.Trim();
        var original = profiles.At(editing);
        if (key == "" && original != null && original.url == url && original.vendor == (string)vendor.SelectedItem) key = original.key;
        Uri uri;
        if (!Uri.TryCreate(url, UriKind.Absolute, out uri))
        {
            Invalid(endpoint, "Enter the full endpoint URL, including https://."); return;
        }
        bool local = uri.Host == "localhost" || uri.Host == "127.0.0.1" || uri.Host == "[::1]";
        if (!(uri.Scheme == "https" || (uri.Scheme == "http" && local)) ||
            uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "")
        {
            Invalid(endpoint, "Use HTTPS without credentials, a query or a fragment. HTTP is allowed on localhost."); return;
        }
        if (!System.Text.RegularExpressions.Regex.IsMatch(model.Text.Trim(), @"^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,180}$"))
        {
            Invalid(model, "Enter a valid model ID from your provider, without spaces."); return;
        }
        if (!(local && key == "") && !System.Text.RegularExpressions.Regex.IsMatch(key, @"^[!-~]{1,4096}$"))
        {
            Invalid(secret, key == "" ? "Enter the API key for this provider." : "Check the API key for spaces or invalid characters."); return;
        }
        try
        {
            var next = new Profile { vendor = (string)vendor.SelectedItem, model = model.Text.Trim(), url = url, key = key };
            var updated = new Profiles { saved = new List<Profile>(profiles.saved), vision = vision };
            int index = updated.saved.FindIndex(p => p.vendor == next.vendor && p.model == next.model && p.url == next.url);
            if (index >= 0 && index != editing) { Notice("Select that saved profile to update it."); return; }
            if (index < 0) { index = updated.saved.Count; updated.saved.Add(next); }
            else updated.saved[index] = next;
            updated.active = index;
            Persist(updated);
            Settings(false);
            if (mode == "Gemini" || mode == "Search") Choose("Pi"); else Choose(mode);
        }
        catch { Notice("Windows could not save this provider."); }
    }
    void Menu(string name, string[] items, Action<string> select)
    {
        var menu = new ContextMenu
        {
            PlacementTarget = Btn(name), Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom,
            Template = (ControlTemplate)panel.Resources["MenuSurface"],
            FontFamily = panel.FontFamily, FontSize = 14,
            MinWidth = Btn(name).ActualWidth,
            MaxWidth = panel.Width - 48, MaxHeight = Math.Min(360, panel.MaxHeight)
        };
        int current = name == "Mode" ? Array.IndexOf(items, mode) :
            name == "Saved" ? editing + 1 : name == "Vision" ? vision + 1 : -1;
        foreach (string value in items)
        {
            string label = Label(value);
            var item = new MenuItem { Header = label, Style = (Style)panel.Resources["Choice"],
                IsChecked = menu.Items.Count == current };
            AutomationProperties.SetName(item, label);
            if (label.Length > 42) item.ToolTip = label;
            item.Click += (s, e) => select(value);
            menu.Items.Add(item);
        }
        menu.IsOpen = true;
    }
    string Label(string item)
    {
        switch (item)
        {
            case "Auto": return autoWindow ? "Turn off auto-attach" : "Auto-attach window on open";
            case "Window": return "Previous window";
            case "Screen": return "Entire display";
            case "Area": return "Select an area";
            case "Search": return "Search · Gemini + web";
            case "Gemini": return "Gemini · Google account";
            case "API key": return "Quick Question · API key";
            case "Pi": return "Pi agent · API key";
            case "Preview": return "Freefall · dry run";
            case "Live": return "Freefall · live control";
            case "Windows MCP": return "Windows MCP · window titles and UI text";
            default: return item;
        }
    }
    void Choose(string value)
    {
        string draft = question.Text;
        Reset(); mode = value;
        question.Text = draft;
        question.CaretIndex = draft.Length;
        if (value == "Search") Notice("Sends the query to Wikipedia or configured Tavily, then to Gemini.");
        if (value != "Gemini" && value != "Search")
        {
            if (Destination == null) Settings(true);
            else Notice(Destination.model + "   ·   " + new Uri(Destination.url).Host + "   ·   API charges may apply");
        }
        Refresh();
    }
    void Refresh()
    {
        bool empty = question.Text.Trim().Length == 0;
        Visible("Hint", question.Text.Length == 0);
        string hint = Local ? "Find apps and files" : mode == "Search" ? "Search the web" : mode == "Live" || mode == "Preview" ? "Describe a computer task" :
            Get<StackPanel>("Messages").Children.Count == 0 ? "Ask anything" : "Ask a follow-up";
        Get<TextBlock>("Hint").Text = hint;
        AutomationProperties.SetName(question, hint);
        bool capture = empty && CanAttach;
        Get<TextBlock>("ActionIcon").Text = busy ? "\uE71A" : Local ? "\uE72A" : capture ? "\uE722" : "\uE898";
        string title = busy ? "Stop" : Local ? "Open selected result" : capture ? "Select an area" : "Send";
        Get<TextBlock>("ActionLabel").Text = Local ? "Open" : capture && !busy ? "Snip" : title;
        Btn("Send").ToolTip = busy || capture ? title : Local ? "Open selected result (Enter)" : "Send (Enter) · New line (Shift+Enter)";
        AutomationProperties.SetName(Btn("Send"), title);
        if (Local) FindMatches();
        Btn("Send").IsEnabled = Local ? results.Count > 0 : busy || !empty || CanAttach;
        Get<TextBlock>("ModeLabel").Text = Local ? "‹  Back to chat" : mode;
        Visible("ModeCaret", !Local);
        AutomationProperties.SetName(Btn("Mode"), Local ? "Back to chat" : Label(mode));
        Btn("Mode").ToolTip = Local ? "Back to chat (Esc)" : "Choose a model or task";
        Visible("Local", !Local);
        Btn("Local").IsEnabled = !busy;
        foreach (string name in new[] { "Share", "Add" }) { Visible(name, CanAttach); Btn(name).IsEnabled = !busy; }
        Btn("Mode").IsEnabled = !busy;
        Btn("Configure").IsEnabled = !busy && !Local;
        question.IsReadOnly = busy;
    }

    bool CanAttach { get { return !Local && (mode == "Gemini" || (mode == "API key" && account != null)); } }
    void UpdateAutoLabel()
    {
        Get<TextBlock>("ShareLabel").Text = autoWindow ? "Auto window" : "Share screen";
        AutomationProperties.SetName(Btn("Share"), autoWindow ? "Share screen, auto-attach on" : "Share screen");
        Btn("Share").ToolTip = autoWindow ? "Auto-attach is on. Change capture options" : "Capture a window, display or area";
    }
    void ToggleAuto()
    {
        try
        {
            if (autoWindow) File.Delete(autoFile);
            else
            {
                Directory.CreateDirectory(Path.GetDirectoryName(autoFile));
                File.WriteAllText(autoFile, "1");
            }
        }
        catch (Exception) { Notice("Could not save capture preferences."); return; }
        autoWindow = !autoWindow;
        UpdateAutoLabel();
        if (autoWindow) CaptureWindow();
        else { Detach(); Notice("Auto-attach off."); }
        question.Focus();
    }
    void CaptureFailed()
    {
        Detach();
        Notice("Could not capture that window. Select an area or send without an image.");
    }
    void CaptureWindow()
    {
        Detach();
        IntPtr source = target;
        // PrintWindow may outlive the preview timeout. Avoid retrying that window
        // until its worker returns, while allowing a different window to be captured.
        if (source == IntPtr.Zero || source == handle || !captureWorkers.Add(source))
        {
            CaptureFailed();
            return;
        }
        int version = captureVersion;
        capturing = true;
        Btn("Attachment").Content = "Capturing window\u2026    \u00D7";
        AutomationProperties.SetName(Btn("Attachment"), "Cancel window capture");
        Visible("Attachment", true);
        Notice(null);
        captureTimeout.Start();
        ThreadPool.QueueUserWorkItem(_ => {
            BitmapSource frame = null;
            string png = null;
            try
            {
                frame = Capture.Read("Window", source);
                frame.Freeze();
                png = Capture.Encode(frame);
            }
            catch (Exception) { frame = null; }
            panel.Dispatcher.BeginInvoke(new Action(() => {
                captureWorkers.Remove(source);
                if (version != captureVersion) return;
                captureTimeout.Stop();
                capturing = false;
                if (frame == null) { CaptureFailed(); return; }
                image = frame;
                encoded = png;
                PresentAttachment("Window");
            }));
        });
    }
    void Attach(string kind)
    {
        if (busy || !CanAttach) return;
        if (kind == "Window") { CaptureWindow(); question.Focus(); return; }
        Detach();
        selecting = true;
        try
        {
            if (kind == "Clipboard image")
            {
                image = Clipboard.GetImage();
                if (image == null || (long)image.PixelWidth * image.PixelHeight > 50000000)
                    throw new InvalidOperationException();
            }
            else if (kind == "Image file")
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
            PresentAttachment(kind);
        }
        catch { Detach(); Notice("Capture failed. Try selecting an area."); }
        finally { selecting = false; panel.Show(); panel.Activate(); question.Focus(); }
    }
    void PresentAttachment(string kind)
    {
        AutomationProperties.SetName(Btn("Attachment"), "Remove " + Label(kind));
        context = kind;
        var chip = new StackPanel { Orientation = Orientation.Horizontal };
        if (image != null)
        {
            chip.Children.Add(new Image { Source = image, Height = 35, MaxWidth = 85, Margin = new Thickness(0, 0, 8, 0) });
            Btn("Attachment").ToolTip = new Image { Source = image, MaxWidth = 440, MaxHeight = 280 };
        }
        else Btn("Attachment").ToolTip = "Reads visible UI text when sent. Click to remove.";
        chip.Children.Add(new TextBlock { Text = Label(kind) + "    \u00D7", VerticalAlignment = VerticalAlignment.Center });
        Btn("Attachment").Content = chip; Visible("Attachment", true);
        var destination = mode == "Gemini" ? "Gemini" : new Uri(account.url).Host;
        Notice("Shared with " + destination + " once when you send. Click the attachment to remove.");
    }
    void Detach()
    {
        captureVersion++;
        captureTimeout.Stop();
        capturing = false;
        encoded = null;
        image = null; context = null; Btn("Attachment").Content = null; Btn("Attachment").ToolTip = null;
        Visible("Attachment", false);
    }
    void Cancel()
    {
        CloseApproval();
        ClearPartial();
        Write(new { mode = "Cancel" }); request++; busy = false; Refresh(); Notice("Stopped.");
        question.Focus();
    }
    void YieldDesktop()
    {
        returnAfterAnswer = true;
        panel.Hide();
        if (target != IntPtr.Zero && target != handle) SetForegroundWindow(target);
    }
    void Reset()
    {
        if (Local) ToggleLocal();
        partialAnswer = null;
        CloseApproval();
        Write(new { mode = "Reset" }); request++; busy = false;
        Get<StackPanel>("Messages").Children.Clear(); Settings(false);
        AutomationProperties.SetName(Get<ScrollViewer>("Answers"), "");
        question.Clear(); Detach(); Refresh();
    }
    void Ask()
    {
        if (Local) { if (results.Count > 0) OpenMatch(results[selected]); return; }
        string text = question.Text.Trim();
        if (text == "" || busy) return;
        if (capturing) { Notice("Wait for the preview or remove the capture to send text only."); return; }
        bool personal = mode != "Search" && mode != "Gemini";
        if (personal && Destination == null) { Settings(true); return; }
        if (Direct)
        {
            string warning = mode == "Live" ? "Allow mouse and keyboard control? Press Esc twice to stop." : "Preview only. No mouse or keyboard input.";
            prompting = true;
            try
            {
                if (MessageBox.Show(panel, warning + "\n\nScreenshots will go to " + Destination.url + " (" + Destination.model + "). API charges may apply.\n\n" + text,
                    "Freefall", MessageBoxButton.OKCancel, MessageBoxImage.Warning, MessageBoxResult.Cancel) != MessageBoxResult.OK) return;
            }
            finally { EndPrompt(); }
            if (exiting) return;
        }
        bool desktop = mode == "Live" || mode == "Preview" || context == "Windows MCP";
        try
        {
            if (desktop) YieldDesktop();
            Write(new
            {
                id = ++request,
                mode = mode,
                text = text,
                context = context,
                image = image == null ? null : (encoded ?? Capture.Encode(image)),
                profile = personal ? Destination : null,
                freefallProfile = mode == "Pi" ? profiles.At(profiles.vision) : null
            });
        }
        catch
        {
            if (desktop) Show(false);
            Notice("Unable to send. Try a smaller selection."); return;
        }
        busy = true;
        Detach(); Refresh(); Notice(mode == "Live" ? "Freefall running · Esc twice to stop" : mode + " working…");
    }
    void Approve(Reply reply)
    {
        if (!busy || reply.id != request || mode != "Pi" || prompting || (!panel.IsVisible && !returnAfterAnswer))
        {
            Write(new { approval = reply.approval, decision = "" });
            return;
        }
        if (returnAfterAnswer) Show(false);
        string decision = "";
        prompting = true;
        try
        {
            if ((reply.kind == "confirm" || reply.kind == "desktop") &&
                MessageBox.Show(panel, reply.message, "Allow once?", MessageBoxButton.OKCancel,
                    MessageBoxImage.Question, MessageBoxResult.Cancel) == MessageBoxResult.OK)
                decision = "allow";
            if (reply.kind == "folder")
            {
                using (var picker = new System.Windows.Forms.FolderBrowserDialog { Description = reply.message })
                    if (picker.ShowDialog(this) == System.Windows.Forms.DialogResult.OK) decision = picker.SelectedPath;
            }
        }
        finally { EndPrompt(); }
        if (!exiting && busy && reply.id == request)
        {
            if (reply.kind == "desktop" && decision == "allow") YieldDesktop();
            Write(new { approval = reply.approval, decision = decision });
        }
    }
    void ClearPartial()
    {
        if (partialAnswer == null) return;
        var messages = Get<StackPanel>("Messages").Children;
        messages.Remove(partialAnswer);
        partialAnswer = null;
        Visible("Answers", messages.Count > 0);
    }
    void Receive(Reply reply)
    {
        if (exiting) return;
        if (reply.approval != 0)
        {
            Approve(reply);
            return;
        }
        if (reply.show)
        {
            Show();
            Write(new { id = reply.id, shown = panel.IsVisible || selecting });
            return;
        }
        if (reply.id != request || !busy) return;
        var scroll = Get<ScrollViewer>("Answers");
        var list = Get<StackPanel>("Messages");
        if (reply.delta != null)
        {
            bool follow = partialAnswer == null || scroll.ScrollableHeight - scroll.VerticalOffset < 4;
            if (partialAnswer == null)
            {
                partialAnswer = Paragraph("");
                list.Children.Add(partialAnswer);
                Visible("Answers", true);
                Notice("Gemini is answering…");
            }
            partialAnswer.AppendText(reply.delta);
            if (follow) scroll.ScrollToEnd();
            return;
        }
        // Keep the passage under the reader's eyes when the final response
        // replaces streamed text and inserts the prompt above it.
        bool streamed = partialAnswer != null && scroll.ScrollableHeight > 0;
        double originalOffset = scroll.VerticalOffset;
        bool following = streamed && scroll.ScrollableHeight - originalOffset < 4;
        double readingOffset = streamed ? originalOffset - partialAnswer.TranslatePoint(new Point(), list).Y : 0;
        ClearPartial();
        busy = false;
        CloseApproval();
        if (returnAfterAnswer) Show(false);
        if (!String.IsNullOrEmpty(reply.error)) { Notice(reply.error); Refresh(); return; }
        Notice(null);
        var turn = new StackPanel();
        list.Children.Add(turn);
        var prompt = new TextBlock { Text = question.Text, TextWrapping = TextWrapping.Wrap, FontSize = 15 };
        turn.Children.Add(new Border
        {
            Child = prompt,
            CornerRadius = new CornerRadius(10, 3, 10, 10),
            Background = (Brush)panel.Resources["Surface"],
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(56, 8, 0, 10),
            Padding = new Thickness(14, 9, 14, 9)
        });
        var answer = Paragraph(reply.text);
        var heading = new DockPanel { Margin = new Thickness(2, 0, 0, 0) };
        var copy = new Button { Content = "Copy", Padding = new Thickness(8, 3, 8, 3),
            MinHeight = 26, MinWidth = 62, FontSize = 12, ToolTip = "Copy this answer to the clipboard" };
        AutomationProperties.SetName(copy, "Copy answer");
        AutomationProperties.SetLiveSetting(copy, AutomationLiveSetting.Polite);
        var resetCopy = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        resetCopy.Tick += (s, e) => {
            resetCopy.Stop();
            copy.Content = "Copy";
            AutomationProperties.SetName(copy, "Copy answer");
        };
        copy.Click += (s, e) => {
            try
            {
                Clipboard.SetText(answer.Text);
                copy.Content = "Copied";
                AutomationProperties.SetName(copy, "Answer copied");
                Announce(copy);
                resetCopy.Stop();
                resetCopy.Start();
            }
            catch (ExternalException) { Notice("Clipboard busy. Try copying again."); }
        };
        DockPanel.SetDock(copy, Dock.Right);
        heading.Children.Add(copy);
        heading.Children.Add(new TextBlock {
            Text = mode == "API key" && account != null ? account.model : mode,
            TextTrimming = TextTrimming.CharacterEllipsis, FontWeight = FontWeights.SemiBold, FontSize = 13,
            Foreground = (Brush)panel.Resources["Accent"], VerticalAlignment = VerticalAlignment.Center
        });
        turn.Children.Add(heading);
        turn.Children.Add(answer);
        if (reply.cards != null) foreach (var card in reply.cards)
        {
            Uri uri;
            if (!Uri.TryCreate(card.url, UriKind.Absolute, out uri) || uri.Scheme != "https" || uri.UserInfo != "") continue;
            var content = new StackPanel();
            content.Children.Add(new TextBlock { Text = card.title, FontSize = 16, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap });
            content.Children.Add(Paragraph(card.body));
            var link = new Button { Content = uri.Host + "  ↗", ToolTip = uri.AbsoluteUri, Foreground = (Brush)panel.Resources["Accent"], HorizontalAlignment = HorizontalAlignment.Left };
            link.Click += (s, e) =>
            {
                try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
                catch { Notice("Could not open this link."); }
            };
            content.Children.Add(link);
            turn.Children.Add(new Border
            {
                Child = content,
                CornerRadius = new CornerRadius(10),
                BorderThickness = new Thickness(1),
                BorderBrush = (Brush)panel.Resources["Edge"],
                Background = (Brush)panel.Resources["Surface"],
                Padding = new Thickness(12),
                Margin = new Thickness(0, 4, 0, 4)
            });
        }
        // Evict whole turns so a label, link or copy button never outlives its answer.
        double evictedHeight = 0;
        while (list.Children.Count > 14)
        {
            evictedHeight += list.Children[0].RenderSize.Height;
            list.Children.RemoveAt(0);
        }
        Visible("Answers", true); question.Clear(); Refresh();
        scroll.UpdateLayout();
        double answerTop = answer.TranslatePoint(new Point(), list).Y;
        if (following) scroll.ScrollToEnd();
        else if (streamed && readingOffset >= 0) scroll.ScrollToVerticalOffset(answerTop + readingOffset);
        else if (streamed && evictedHeight > 0) scroll.ScrollToVerticalOffset(Math.Max(0, originalOffset - evictedHeight));
        else if (!streamed)
        {
            // Show the entire question, or start at the answer heading for a long prompt.
            var start = prompt.ActualHeight <= scroll.ViewportHeight / 3 ? (FrameworkElement)turn : heading;
            scroll.ScrollToVerticalOffset(start.TranslatePoint(new Point(), list).Y);
        }
        AutomationProperties.SetName(scroll, reply.text);
        Announce(scroll);
        if (panel.IsActive) question.Focus();
    }
    TextBox Paragraph(string text)
    {
        var paragraph = new TextBox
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
        TextBlock.SetLineHeight(paragraph, 24);
        return paragraph;
    }
}
