using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

partial class Launcher
{
    sealed class Match
    {
        public string Name, File;
        public bool App;
    }

    // Enumerate names only. Do not follow directory junctions or open file
    // contents. Only Start Menu entries are eligible for direct launch.
    static void Collect(List<Match> entries, string folder, bool apps, int depth)
    {
        if (String.IsNullOrEmpty(folder) || depth > 8 || entries.Count >= 10000) return;
        try
        {
            foreach (var item in new DirectoryInfo(folder).EnumerateFileSystemInfos())
            {
                if (entries.Count >= 10000) break;
                var flags = item.Attributes;
                if ((flags & (FileAttributes.Hidden | FileAttributes.System)) != 0) continue;
                if ((flags & FileAttributes.Directory) != 0)
                {
                    if (apps && (flags & FileAttributes.ReparsePoint) == 0)
                        Collect(entries, item.FullName, true, depth + 1);
                    continue;
                }
                if (apps && !String.Equals(item.Extension, ".lnk", StringComparison.OrdinalIgnoreCase)) continue;
                entries.Add(new Match { Name = apps ? Path.GetFileNameWithoutExtension(item.Name) : item.Name,
                    File = item.FullName, App = apps });
            }
        }
        catch (UnauthorizedAccessException) { }
        catch (IOException) { }
    }

    string draft;
    bool Local { get { return draft != null; } }
    int generation, selected;
    List<Match> entries;
    readonly List<Match> results = new List<Match>();

    void ToggleLocal()
    {
        if (busy || Get<StackPanel>("Settings").IsVisible) return;
        generation++;
        if (Local)
        {
            string restore = draft;
            draft = null;
            entries = null;
            results.Clear();
            Get<StackPanel>("Matches").Children.Clear();
            Visible("LocalScroll", false);
            Visible("Answers", Get<StackPanel>("Messages").Children.Count != 0);
            Visible("Attachment", context != null);
            question.Text = restore;
            question.CaretIndex = restore.Length;
            Notice(context == null ? null : "Attachment ready. Send shares it once.");
        }
        else
        {
            if (capturing) Detach();
            draft = question.Text;
            Visible("Answers", false);
            Visible("Attachment", false);
            question.Clear();
            Notice("Looking for Start Menu apps and files on Desktop and in Documents…");
            int current = generation;
            ThreadPool.QueueUserWorkItem(_ => {
                var found = new List<Match>();
                foreach (var location in new[] { Environment.SpecialFolder.Programs, Environment.SpecialFolder.CommonPrograms,
                    Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.MyDocuments })
                    Collect(found, Environment.GetFolderPath(location),
                        location == Environment.SpecialFolder.Programs || location == Environment.SpecialFolder.CommonPrograms, 0);
                panel.Dispatcher.BeginInvoke(new Action(() => {
                    if (generation != current) return;
                    entries = found;
                    Refresh();
                }));
            });
        }
        Refresh();
        question.Focus();
    }

    void FindMatches()
    {
        if (entries == null) return;
        var rows = Get<StackPanel>("Matches");
        rows.Children.Clear();
        results.Clear();
        var query = question.Text.Trim();
        if (query.Length > 0)
            results.AddRange(entries.Where(x => x.Name.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0)
                .OrderByDescending(x => x.Name.StartsWith(query, StringComparison.OrdinalIgnoreCase))
                .ThenBy(x => x.Name.Length).ThenBy(x => x.Name).Take(6));
        foreach (var match in results)
        {
            var row = new DockPanel();
            row.Children.Add(new TextBlock {
                FontFamily = new FontFamily("Segoe MDL2 Assets"), Text = match.App ? "\uE71D" : "\uE8A5",
                VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0,0,10,0),
                Foreground = (Brush)panel.Resources["Accent"]
            });
            var action = new TextBlock { Text = match.App ? "Open app" : "Show in folder",
                FontSize = 12, VerticalAlignment = VerticalAlignment.Center, Foreground = (Brush)panel.Resources["Muted"] };
            DockPanel.SetDock(action, Dock.Right);
            row.Children.Add(action);
            row.Children.Add(new TextBlock { Text = match.Name, TextTrimming = TextTrimming.CharacterEllipsis, Margin = new Thickness(0,0,10,0) });
            var button = new Button { Content = row, ToolTip = match.File, HorizontalContentAlignment = HorizontalAlignment.Stretch,
                Padding = new Thickness(12,8,12,8) };
            AutomationProperties.SetName(button, action.Text + " " + match.Name);
            button.Click += (s, e) => OpenMatch(match);
            rows.Children.Add(button);
        }
        Visible("LocalScroll", results.Count > 0);
        Notice(results.Count > 0 ? null : query.Length == 0 ? "Start Menu apps and files on Desktop and in Documents. Searches stay on this PC." :
            "No matching apps or files here. Try a shorter name.");
        SelectMatch(0);
    }

    void SelectMatch(int index)
    {
        if (results.Count == 0) return;
        selected = (index + results.Count) % results.Count;
        var rows = Get<StackPanel>("Matches").Children;
        for (int i = 0; i < rows.Count; i++)
        {
            var button = (Button)rows[i];
            button.Background = i == selected ? (Brush)panel.Resources["Selection"] : Brushes.Transparent;
            button.Foreground = (Brush)panel.Resources[i == selected ? "Ink" : "Muted"];
        }
        bool app = results[selected].App;
        Get<TextBlock>("ActionLabel").Text = app ? "Open" : "Show in folder";
        Btn("Send").ToolTip = app ? "Open selected app (Enter)" : "Show selected file in folder (Enter)";
        AutomationProperties.SetName(Btn("Send"), app ? "Open selected result" : "Show selected file in folder");
        ((Button)rows[selected]).BringIntoView();
    }

    void OpenMatch(Match match)
    {
        try
        {
            if (!File.Exists(match.File)) throw new FileNotFoundException();
            var start = match.App ? new System.Diagnostics.ProcessStartInfo(match.File) :
                new System.Diagnostics.ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),
                    "explorer.exe"), "/select,\"" + match.File + "\"");
            start.UseShellExecute = true;
            System.Diagnostics.Process.Start(start);
            if (Local) ToggleLocal();
            Hide(false);
        }
        catch { Notice("Could not open this result. Check that it still exists."); }
    }
}
