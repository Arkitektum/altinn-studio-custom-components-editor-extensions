namespace AltinnCustomComponents.VisualStudio;

using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Text;
using Newtonsoft.Json.Linq;
using StreamJsonRpc;

/// <summary>
/// The language server (`node server/server.js --stdio`), started on first use and shared by every layout in Visual
/// Studio. Visual Studio does not start language servers for its own JSON document type, so the extension starts it and
/// talks to it itself: it sends a layout's text before each request, and asks for hover texts and completion rows.
/// </summary>
internal sealed class LayoutServer
{
    /// <summary>How many times the server is started again after it stops, before the extension gives up for the session.</summary>
    private const int MaxStarts = 3;

    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly Dictionary<string, int> sentVersions = new(StringComparer.OrdinalIgnoreCase);
    private JsonRpc? rpc;
    private int starts;

    public static LayoutServer Instance { get; } = new();

    /// <summary>
    /// Sends a request about a layout, with its text as it is in the editor, and returns the answer, or null when the
    /// server has none or cannot be reached.
    /// </summary>
    public async Task<JToken?> RequestAsync(ITextSnapshot snapshot, string path, string method, JObject parameters, CancellationToken cancellationToken)
    {
        string uri = new Uri(path).AbsoluteUri;
        JsonRpc? connection;
        await this.gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            connection = await this.ConnectAsync().ConfigureAwait(false);
            if (connection is null)
            {
                return null;
            }

            await this.SendTextAsync(connection, uri, snapshot).ConfigureAwait(false);
        }
        finally
        {
            this.gate.Release();
        }

        parameters["textDocument"] = new JObject { ["uri"] = uri };
        try
        {
            JToken? answer = await connection.InvokeWithParameterObjectAsync<JToken?>(method, parameters, cancellationToken).ConfigureAwait(false);
            return answer is null || answer.Type == JTokenType.Null ? null : answer;
        }
        catch (OperationCanceledException)
        {
            return null;
        }
        catch (Exception error) when (error is RemoteInvocationException || error is ConnectionLostException || error is ObjectDisposedException)
        {
            Log.Write($"{method} failed: {error.Message}");
            return null;
        }
    }

    /// <summary>The server's text of a layout is kept equal to the editor's: opened once, then replaced whenever it changes.</summary>
    private async Task SendTextAsync(JsonRpc connection, string uri, ITextSnapshot snapshot)
    {
        int version = snapshot.Version.VersionNumber;
        if (!this.sentVersions.TryGetValue(uri, out int sent))
        {
            await connection.NotifyWithParameterObjectAsync(
                "textDocument/didOpen",
                new JObject { ["textDocument"] = new JObject { ["uri"] = uri, ["languageId"] = "json", ["version"] = version, ["text"] = snapshot.GetText() } }).ConfigureAwait(false);
        }
        else if (sent != version)
        {
            await connection.NotifyWithParameterObjectAsync(
                "textDocument/didChange",
                new JObject
                {
                    ["textDocument"] = new JObject { ["uri"] = uri, ["version"] = version },
                    ["contentChanges"] = new JArray(new JObject { ["text"] = snapshot.GetText() }),
                }).ConfigureAwait(false);
        }

        this.sentVersions[uri] = version;
    }

    private async Task<JsonRpc?> ConnectAsync()
    {
        if (this.rpc is not null)
        {
            return this.rpc;
        }

        if (this.starts >= MaxStarts)
        {
            return null;
        }

        this.starts++;
        string serverPath = Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)!, "server", "server.js");
        Process process = new()
        {
            StartInfo = new ProcessStartInfo
            {
                // Found on PATH. The apps' own builds run npm, so Node.js is installed wherever the apps are built.
                FileName = "node",
                Arguments = $"\"{serverPath}\" --stdio",
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
            },
        };

        // The server logs to standard error: that it started, each document and request by file name, and failures.
        process.ErrorDataReceived += (_, line) =>
        {
            if (line.Data is not null)
            {
                Log.Write(line.Data);
            }
        };

        try
        {
            process.Start();
        }
        catch (Win32Exception error)
        {
            Log.Write($"Could not start node, is Node.js installed and on PATH? {error.Message}");
            this.starts = MaxStarts;
            return null;
        }

        process.BeginErrorReadLine();
        Log.Write($"Started node with server.js (found: {File.Exists(serverPath)})");

        JsonRpc connection = new(new HeaderDelimitedMessageHandler(process.StandardInput.BaseStream, process.StandardOutput.BaseStream, new JsonMessageFormatter()));
        connection.Disconnected += (_, args) =>
        {
            Log.Write($"The language server stopped: {args.Reason} {args.Description}");
            this.rpc = null;
            this.sentVersions.Clear();
        };
        connection.StartListening();

        try
        {
            await connection.InvokeWithParameterObjectAsync<JToken>(
                "initialize",
                new JObject
                {
                    ["processId"] = Process.GetCurrentProcess().Id,
                    ["clientInfo"] = new JObject { ["name"] = "Visual Studio" },
                    ["rootUri"] = null,
                    ["capabilities"] = new JObject(),
                    ["initializationOptions"] = new JObject { ["previewLanguage"] = "nb" },
                }).ConfigureAwait(false);
            await connection.NotifyWithParameterObjectAsync("initialized", new JObject()).ConfigureAwait(false);
        }
        catch (Exception error) when (error is RemoteInvocationException || error is ConnectionLostException)
        {
            Log.Write($"The language server did not initialize: {error.Message}");
            connection.Dispose();
            return null;
        }

        this.rpc = connection;
        return connection;
    }
}

/// <summary>
/// The extension's log, %TEMP%\altinn-custom-components-visualstudio.log, started afresh in each Visual Studio session.
/// Only file names are written, never whole paths, since a path can hold the user's name.
/// </summary>
internal static class Log
{
    private static readonly object Lock = new();
    private static readonly string FilePath = Path.Combine(Path.GetTempPath(), "altinn-custom-components-visualstudio.log");
    private static bool started;

    public static void Write(string line)
    {
        try
        {
            lock (Lock)
            {
                string entry = $"{DateTime.Now:HH:mm:ss} {line}{Environment.NewLine}";
                if (started)
                {
                    File.AppendAllText(FilePath, entry);
                }
                else
                {
                    File.WriteAllText(FilePath, entry);
                    started = true;
                }
            }
        }
        catch (IOException)
        {
            // A log that cannot be written must not stop the extension.
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
