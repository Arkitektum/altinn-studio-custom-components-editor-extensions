namespace AltinnCustomComponents.VisualStudio;

using System;
using System.Collections.Generic;
using System.ComponentModel.Composition;
using Microsoft.VisualStudio.Text;
using Microsoft.VisualStudio.Text.Adornments;
using Microsoft.VisualStudio.Text.Tagging;
using Microsoft.VisualStudio.Threading;
using Microsoft.VisualStudio.Utilities;

/// <summary>
/// A warning squiggle on each of the server's warnings, such as an id in `resourceBindings` that neither the app nor the
/// package has, and grey dots under each of its hints, such as an id without a text in some of the app's languages, with
/// the server's message as tooltip, as in VS Code.
/// </summary>
[Export(typeof(ITaggerProvider))]
[ContentType("JSON")]
[TagType(typeof(IErrorTag))]
internal sealed class LayoutWarningTaggerProvider : ITaggerProvider
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    [Import]
    internal JoinableTaskContext JoinableTaskContext { get; set; } = null!;

    public ITagger<T>? CreateTagger<T>(ITextBuffer buffer)
        where T : ITag
    {
        LayoutAnnotations? annotations = LayoutAnnotations.For(buffer, this.Server, this.JoinableTaskContext);
        return annotations is null ? null : new LayoutWarningTagger(annotations) as ITagger<T>;
    }
}

internal sealed class LayoutWarningTagger : ITagger<IErrorTag>
{
    private readonly LayoutAnnotations annotations;

    public LayoutWarningTagger(LayoutAnnotations annotations)
    {
        this.annotations = annotations;
        annotations.Changed += (_, _) => this.TagsChanged?.Invoke(this, new SnapshotSpanEventArgs(new SnapshotSpan(annotations.Snapshot, 0, annotations.Snapshot.Length)));
    }

    public event EventHandler<SnapshotSpanEventArgs>? TagsChanged;

    public IEnumerable<ITagSpan<IErrorTag>> GetTags(NormalizedSnapshotSpanCollection spans)
    {
        if (spans.Count == 0)
        {
            yield break;
        }

        ITextSnapshot snapshot = spans[0].Snapshot;
        foreach (LayoutWarning warning in this.annotations.Warnings)
        {
            SnapshotSpan span = warning.Span.GetSpan(snapshot);
            if (spans.IntersectsWith(span))
            {
                yield return new TagSpan<IErrorTag>(span, new ErrorTag(warning.IsHint ? PredefinedErrorTypeNames.HintedSuggestion : PredefinedErrorTypeNames.Warning, warning.Message));
            }
        }
    }
}
