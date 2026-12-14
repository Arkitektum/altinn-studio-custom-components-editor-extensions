namespace AltinnCustomComponents.VisualStudio;

using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Extensibility;
using Microsoft.VisualStudio.Extensibility.Documents;
using Microsoft.VisualStudio.Extensibility.Editor;

/// <summary>
/// Writes what the extension does to its own pane in the Output window ("Altinn Custom Components"), so a tester can see
/// how far it gets. Only file names are written, never whole paths, since a path can hold the user's name.
/// </summary>
internal static class DiagnosticLog
{
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static OutputChannel? channel;

    /// <summary>Writes a line, and never throws: a log that fails must not stop the extension.</summary>
    public static async Task WriteAsync(VisualStudioExtensibility extensibility, string line)
    {
        try
        {
            await Gate.WaitAsync();
            try
            {
                channel ??= await extensibility.Views().Output.CreateOutputChannelAsync("Altinn Custom Components", CancellationToken.None);
                await channel.WriteLineAsync($"{DateTime.Now:HH:mm:ss} {line}");
            }
            finally
            {
                Gate.Release();
            }
        }
        catch (Exception)
        {
            // Nothing to fall back to.
        }
    }

    /// <summary>The file name of the document a view shows.</summary>
    public static string FileName(ITextViewSnapshot textView) => Path.GetFileName(textView.Document.Uri.LocalPath);
}

/// <summary>
/// Notes every file opened from a layouts folder, whatever its document type. It shows that the extension is loaded and
/// sees the file.
/// </summary>
[VisualStudioContribution]
internal class LayoutFileLogger : ExtensionPart, ITextViewOpenClosedListener
{
    public LayoutFileLogger(Extension extension, VisualStudioExtensibility extensibility)
        : base(extension, extensibility)
    {
    }

    /// <inheritdoc/>
    public TextViewExtensionConfiguration TextViewExtensionConfiguration => new()
    {
        AppliesTo = [DocumentFilter.FromGlobPattern("**/layouts/*.json", relativePath: false)],
    };

    /// <inheritdoc/>
    public Task TextViewOpenedAsync(ITextViewSnapshot textView, CancellationToken cancellationToken) =>
        DiagnosticLog.WriteAsync(this.Extensibility, $"Opened {DiagnosticLog.FileName(textView)} from a layouts folder");

    /// <inheritdoc/>
    public Task TextViewClosedAsync(ITextViewSnapshot textView, CancellationToken cancellationToken) => Task.CompletedTask;
}

/// <summary>
/// Notes every file Visual Studio opens as the JSON document type, the type the language server is tied to. A layout
/// noted by <see cref="LayoutFileLogger"/> but not here means "JSON" is the wrong type name.
/// </summary>
[VisualStudioContribution]
internal class JsonDocumentLogger : ExtensionPart, ITextViewOpenClosedListener
{
    public JsonDocumentLogger(Extension extension, VisualStudioExtensibility extensibility)
        : base(extension, extensibility)
    {
    }

    /// <inheritdoc/>
    public TextViewExtensionConfiguration TextViewExtensionConfiguration => new()
    {
        AppliesTo = [DocumentFilter.FromDocumentType("JSON")],
    };

    /// <inheritdoc/>
    public Task TextViewOpenedAsync(ITextViewSnapshot textView, CancellationToken cancellationToken) =>
        DiagnosticLog.WriteAsync(this.Extensibility, $"Opened {DiagnosticLog.FileName(textView)} as the JSON document type");

    /// <inheritdoc/>
    public Task TextViewClosedAsync(ITextViewSnapshot textView, CancellationToken cancellationToken) => Task.CompletedTask;
}
