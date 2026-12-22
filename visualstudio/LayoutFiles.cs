namespace AltinnCustomComponents.VisualStudio;

using System;
using System.IO;
using Microsoft.VisualStudio.Text;

/// <summary>
/// Which documents are layout files or one of an app's own resource files. For layouts, the same rule as isLayoutPath
/// in ../src/textStore.ts: a .json file directly in a layouts folder somewhere under App/ui. The server checks again,
/// this only keeps the extension out of other JSON.
/// </summary>
internal static class LayoutFiles
{
    /// <summary>The file a buffer was opened from, or null for one that has none.</summary>
    public static string? PathOf(ITextBuffer buffer) =>
        buffer.Properties.TryGetProperty(typeof(ITextDocument), out ITextDocument document) ? document.FilePath : null;

    public static bool IsLayout(string? path)
    {
        if (path is null || !path.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        string[] segments = path.Split(new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length < 4 || !segments[segments.Length - 2].Equals("layouts", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        for (int i = 0; i < segments.Length - 3; i++)
        {
            if (segments[i].Equals("App", StringComparison.OrdinalIgnoreCase) && segments[i + 1].Equals("ui", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Whether the file is one of an app's own resource files, App/config/texts/resource.&lt;lang&gt;.json, where the
    /// server points out entries that copy the components package. The same rule as findResourceFile in
    /// ../src/textStore.ts.
    /// </summary>
    public static bool IsAppResource(string? path)
    {
        if (path is null)
        {
            return false;
        }

        string[] segments = path.Split(new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries);
        int last = segments.Length - 1;
        return last >= 3
            && segments[last].StartsWith("resource.", StringComparison.Ordinal)
            && segments[last].EndsWith(".json", StringComparison.Ordinal)
            && segments[last - 1] == "texts"
            && segments[last - 2] == "config"
            && segments[last - 3] == "App";
    }

    /// <summary>The language server's position (line, and UTF-16 character within it) of a point.</summary>
    public static (int Line, int Character) PositionOf(SnapshotPoint point)
    {
        ITextSnapshotLine line = point.GetContainingLine();
        return (line.LineNumber, point.Position - line.Start.Position);
    }

    /// <summary>The point of a language server position, kept inside the snapshot.</summary>
    public static SnapshotPoint PointAt(ITextSnapshot snapshot, int line, int character)
    {
        ITextSnapshotLine snapshotLine = snapshot.GetLineFromLineNumber(Math.Min(Math.Max(line, 0), snapshot.LineCount - 1));
        return new SnapshotPoint(snapshot, snapshotLine.Start.Position + Math.Min(Math.Max(character, 0), snapshotLine.Length));
    }
}
