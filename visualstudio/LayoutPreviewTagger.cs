namespace AltinnCustomComponents.VisualStudio;

using System;
using System.Collections.Generic;
using System.ComponentModel.Composition;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.VisualStudio.Text;
using Microsoft.VisualStudio.Text.Editor;
using Microsoft.VisualStudio.Text.Tagging;
using Microsoft.VisualStudio.Threading;
using Microsoft.VisualStudio.Utilities;

/// <summary>
/// The inline preview: an id's text in grey after its closing quote, in Bokmål where the app has it, as in VS Code and
/// Rider. Hovering the id shows its texts in every language.
/// </summary>
[Export(typeof(IViewTaggerProvider))]
[ContentType("JSON")]
[TagType(typeof(IntraTextAdornmentTag))]
[TextViewRole(PredefinedTextViewRoles.Document)]
internal sealed class LayoutPreviewTaggerProvider : IViewTaggerProvider
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    [Import]
    internal JoinableTaskContext JoinableTaskContext { get; set; } = null!;

    public ITagger<T>? CreateTagger<T>(ITextView textView, ITextBuffer buffer)
        where T : ITag
    {
        // Only the view's own document, not buffers it projects.
        if (textView.TextBuffer != buffer)
        {
            return null;
        }

        LayoutAnnotations? annotations = LayoutAnnotations.For(buffer, this.Server, this.JoinableTaskContext);
        return annotations is null ? null : new LayoutPreviewTagger(annotations) as ITagger<T>;
    }
}

internal sealed class LayoutPreviewTagger : ITagger<IntraTextAdornmentTag>
{
    private readonly LayoutAnnotations annotations;

    public LayoutPreviewTagger(LayoutAnnotations annotations)
    {
        this.annotations = annotations;
        annotations.Changed += (_, _) => this.TagsChanged?.Invoke(this, new SnapshotSpanEventArgs(new SnapshotSpan(annotations.Snapshot, 0, annotations.Snapshot.Length)));
    }

    public event EventHandler<SnapshotSpanEventArgs>? TagsChanged;

    /// <summary>Runs on the UI thread, which the adornments, being WPF elements, have to be made on.</summary>
    public IEnumerable<ITagSpan<IntraTextAdornmentTag>> GetTags(NormalizedSnapshotSpanCollection spans)
    {
        if (spans.Count == 0)
        {
            yield break;
        }

        ITextSnapshot snapshot = spans[0].Snapshot;
        foreach (LayoutPreview preview in this.annotations.Previews)
        {
            SnapshotPoint point = preview.Point.GetPoint(snapshot);
            if (!spans.Contains(point))
            {
                continue;
            }

            TextBlock label = new()
            {
                Text = preview.Label,
                Foreground = Brushes.Gray,
                FontStyle = FontStyles.Italic,
                Margin = new Thickness(6, 0, 0, 0),
                IsHitTestVisible = false,
            };
            yield return new TagSpan<IntraTextAdornmentTag>(new SnapshotSpan(point, 0), new IntraTextAdornmentTag(label, null, PositionAffinity.Predecessor));
        }
    }
}

internal static class SnapshotSpanCollectionExtensions
{
    /// <summary>Whether a point lies in one of the spans, its end included, so a preview at the end of a line is found.</summary>
    public static bool Contains(this NormalizedSnapshotSpanCollection spans, SnapshotPoint point)
    {
        foreach (SnapshotSpan span in spans)
        {
            if (point.Position >= span.Start.Position && point.Position <= span.End.Position)
            {
                return true;
            }
        }

        return false;
    }
}
