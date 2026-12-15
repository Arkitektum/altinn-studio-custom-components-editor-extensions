namespace AltinnCustomComponents.VisualStudio;

using System.Collections.Generic;
using Microsoft.VisualStudio.Text.Adornments;
using Newtonsoft.Json.Linq;

/// <summary>
/// Visual Studio's tooltips cannot show Markdown, so the server's `altinn/textInfo` answer, the same texts the VS Code
/// hover shows as a table, is laid out here as lines: the id, then each language's text, the package's text where the
/// app replaces it, and where the text comes from.
/// </summary>
internal static class TextElements
{
    private const string Text = "text";
    private const string Muted = "comment";

    public static ContainerElement Describe(JToken info)
    {
        List<object> lines = new() { new ClassifiedTextElement(new ClassifiedTextRun(Text, (string?)info["id"] ?? string.Empty, ClassifiedTextRunStyle.Bold)) };

        string? message = (string?)info["message"];
        if (message is not null)
        {
            foreach (string line in message.Split('\n'))
            {
                lines.Add(new ClassifiedTextElement(new ClassifiedTextRun(Text, line)));
            }
        }

        foreach (JToken row in info["rows"] as JArray ?? new JArray())
        {
            string text = (string?)row["text"] ?? string.Empty;
            lines.Add(new ClassifiedTextElement(
                new ClassifiedTextRun(Text, $"{(string?)row["language"]}: ", ClassifiedTextRunStyle.Bold),
                new ClassifiedTextRun(Text, text.Length == 0 ? "(empty)" : text)));

            string? packageText = (string?)row["packageText"];
            if (packageText is not null)
            {
                lines.Add(new ClassifiedTextElement(new ClassifiedTextRun(Muted, $"    Package: {(packageText.Length == 0 ? "(empty)" : packageText)}")));
            }

            lines.Add(new ClassifiedTextElement(new ClassifiedTextRun(Muted, $"    {(string?)row["source"]}")));
        }

        return new ContainerElement(ContainerElementStyle.Stacked, lines);
    }
}
