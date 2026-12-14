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
    public override Task<IDuplexPipe?> CreateServerConnectionAsync(CancellationToken cancellationToken)
    {
        string folder = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)!;
        ProcessStartInfo info = new()
        {
            // Found on PATH. The apps' own builds run npm, so Node.js is installed wherever the apps are built.
            FileName = "node",
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        info.ArgumentList.Add(Path.Combine(folder, "server", "server.js"));
        info.ArgumentList.Add("--stdio");

        try
        {
            Process? process = Process.Start(info);
            if (process is not null)
            {
                return Task.FromResult<IDuplexPipe?>(new DuplexPipe(
                    PipeReader.Create(process.StandardOutput.BaseStream),
                    PipeWriter.Create(process.StandardInput.BaseStream)));
            }
        }
        catch (Win32Exception)
        {
            // Node.js is not installed or not on PATH. Returning null tells Visual Studio the server did not start.
        }

        return Task.FromResult<IDuplexPipe?>(null);
    }

    /// <inheritdoc/>
    public override Task OnServerInitializationResultAsync(ServerInitializationResult serverInitializationResult, LanguageServerInitializationFailureInfo? initializationFailureInfo, CancellationToken cancellationToken)
    {
        if (serverInitializationResult == ServerInitializationResult.Failed)
        {
            // Stops Visual Studio from starting a server that cannot start, for the rest of the session.
            this.Enabled = false;
        }

        return base.OnServerInitializationResultAsync(serverInitializationResult, initializationFailureInfo, cancellationToken);
    }
}
