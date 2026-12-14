namespace AltinnCustomComponents.VisualStudio;

using Microsoft.VisualStudio.Extensibility;

/// <summary>
/// The extension's entry point, which Visual Studio reads its name and version from.
/// </summary>
[VisualStudioContribution]
internal class AltinnCustomComponentsExtension : Extension
{
    /// <inheritdoc/>
    public override ExtensionConfiguration ExtensionConfiguration => new()
    {
        Metadata = new(
            id: "AltinnCustomComponents.VisualStudio.6f0d7c52-4b8e-4f0a-9a63-3d2b1e5c8a41",
            version: this.ExtensionAssemblyVersion,
            publisherName: "Arkitektum",
            displayName: "Altinn Custom Components",
            description: "Text resources in Altinn app layouts: shows what each text id says, from the app's texts and the components package. Proof of concept."),
    };
}
