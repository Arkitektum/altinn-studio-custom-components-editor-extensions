namespace AltinnCustomComponents.VisualStudio;

using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipelines;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Extensibility;
using Microsoft.VisualStudio.Extensibility.LanguageServer;
using Microsoft.VisualStudio.RpcContracts.LanguageServerProvider;
using Nerdbank.Streams;

/// <summary>
/// Starts the language server (`node server/server.js --stdio`) for JSON files. A language server can only be tied to a
/// document type, not to a path pattern (the build rejects one without a document type), so Visual Studio hands it every
/// JSON file and the server answers nothing for files outside App/ui/**/layouts.
/// </summary>
[VisualStudioContribution]
internal class LayoutLanguageServerProvider : LanguageServerProvider
{
    /// <inheritdoc/>
    public override LanguageServerProviderConfiguration LanguageServerProviderConfiguration => new(
        "%AltinnCustomComponents.LayoutLanguageServerProvider.DisplayName%",
        [DocumentFilter.FromDocumentType("JSON")]);

    /// <inheritdoc/>
    public override async Task<IDuplexPipe?> CreateServerConnectionAsync(CancellationToken cancellationToken)
    {
        await DiagnosticLog.WriteAsync(this.Extensibility, "Visual Studio asked for the language server");
        string folder = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)!;
        ProcessStartInfo info = new()
        {
            // Found on PATH. The apps' own builds run npm, so Node.js is installed wherever the apps are built.
            FileName = "node",
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        info.ArgumentList.Add(Path.Combine(folder, "server", "server.js"));
        info.ArgumentList.Add("--stdio");

        Process process = new() { StartInfo = info, EnableRaisingEvents = true };
        // The server logs to standard error (started, initialize, failures), which goes to the Output pane line by line.
        process.ErrorDataReceived += (_, line) =>
        {
            if (line.Data is not null)
            {
                _ = DiagnosticLog.WriteAsync(this.Extensibility, line.Data);
            }
        };
        process.Exited += (_, _) => _ = DiagnosticLog.WriteAsync(this.Extensibility, $"The language server stopped, exit code {process.ExitCode}");

        try
        {
            process.Start();
        }
        catch (Win32Exception error)
        {
            // Node.js is not installed or not on PATH. Returning null tells Visual Studio the server did not start.
            await DiagnosticLog.WriteAsync(this.Extensibility, $"Could not start node, is Node.js installed and on PATH? {error.Message}");
            process.Dispose();
            return null;
        }

        process.BeginErrorReadLine();
        await DiagnosticLog.WriteAsync(this.Extensibility, $"Started node with server{Path.DirectorySeparatorChar}server.js, exists: {File.Exists(Path.Combine(folder, "server", "server.js"))}");
        return new DuplexPipe(
            PipeReader.Create(process.StandardOutput.BaseStream),
            PipeWriter.Create(process.StandardInput.BaseStream));
    }

    /// <inheritdoc/>
    public override async Task OnServerInitializationResultAsync(ServerInitializationResult serverInitializationResult, LanguageServerInitializationFailureInfo? initializationFailureInfo, CancellationToken cancellationToken)
    {
        await DiagnosticLog.WriteAsync(
            this.Extensibility,
            $"Language server initialization: {serverInitializationResult} {initializationFailureInfo?.StatusMessage} {initializationFailureInfo?.Exception?.Message}".TrimEnd());
        if (serverInitializationResult == ServerInitializationResult.Failed)
        {
            // Stops Visual Studio from starting a server that cannot start, for the rest of the session.
            this.Enabled = false;
        }

        await base.OnServerInitializationResultAsync(serverInitializationResult, initializationFailureInfo, cancellationToken);
    }
}
