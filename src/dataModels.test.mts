import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { findDataBindingAt, findDataBindings, isUnknownPath, layoutDataType, modelPaths, parseModel } from "./dataModels.ts";
import { parseJsonTree } from "./jsonTree.ts";

/** A model in the shape Altinn Studio writes from an XSD: the root type behind `oneOf`, the rest in `$defs`. */
const studioModel = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "schema.json",
    info: { rootNode: "" },
    "@xsdRootElement": "Dispensasjon",
    type: "object",
    oneOf: [{ $ref: "#/$defs/DispensasjonType" }],
    $defs: {
        DispensasjonType: {
            type: "object",
            properties: {
                metadata: { $ref: "#/$defs/MetadataType" },
                eiendomByggested: { type: "array", items: { $ref: "#/$defs/EiendomType" } },
                begrunnelse: { type: ["string", "null"] },
                antall: { type: "integer" },
                nullable: { anyOf: [{ $ref: "#/$defs/MetadataType" }, { type: "null" }] },
                person: { $ref: "#/$defs/PersonType" },
                "a~b/c": { type: "boolean" },
                pointer: { $ref: "#/$defs/a~1b~0c" },
                elsewhere: { $ref: "x/$defs/MetadataType" },
                nullFirst: { type: ["null", "string"] },
                nullBranchFirst: { anyOf: [{ type: "null" }, {}, { type: "boolean" }] },
                anything: {}
            }
        },
        MetadataType: { properties: { ftbId: { type: "string" } } },
        EiendomType: { allOf: [{ $ref: "#/$defs/BaseType" }], properties: { adresse: { type: "string" }, id: { type: "number" } } },
        BaseType: { properties: { id: { type: "string" }, kommune: { type: "string" } } },
        PersonType: {
            properties: {
                navn: { type: "string" },
                foresatt: { $ref: "#/$defs/PersonType" },
                barn: { type: "array", items: { $ref: "#/$defs/PersonType" } }
            }
        },
        "a/b~c": { type: "number" }
    }
};

describe("modelPaths", () => {
    const listed = (schema: unknown): string[] => modelPaths(schema).map((path) => `${path.path}: ${path.type}`);

    it("lists every path depth first with its type, sections included, through $ref, allOf, anyOf, oneOf and list items", () => {
        assert.deepEqual(listed(studioModel), [
            "metadata: object",
            "metadata.ftbId: string",
            "eiendomByggested: list of object",
            "eiendomByggested.adresse: string",
            "eiendomByggested.id: number",
            "eiendomByggested.kommune: string",
            "begrunnelse: string",
            "antall: integer",
            "nullable: object",
            "nullable.ftbId: string",
            "person: object",
            "person.navn: string",
            "person.foresatt: object",
            "person.barn: list",
            "a~b/c: boolean",
            "pointer: number",
            "elsewhere: value",
            "nullFirst: string",
            "nullBranchFirst: boolean",
            "anything: value"
        ]);
    });

    it("reads a model with its properties at the root, and answers nothing for anything that is not a schema", () => {
        assert.deepEqual(listed({ properties: { a: { type: "string" }, list: { type: "array" } } }), ["a: string", "list: list"]);
        for (const schema of [undefined, null, [], "x", { $ref: "#/nowhere" }]) {
            assert.deepEqual(listed(schema), [], JSON.stringify(schema));
        }
    });

    it("stops a type that refers to itself through allOf, and a model nested deeper than twelve levels", () => {
        const loop = { $defs: { A: { allOf: [{ $ref: "#/$defs/A" }], properties: { x: { type: "string" } } } }, $ref: "#/$defs/A" };
        assert.deepEqual(listed(loop), ["x: string"]);
        let deep: Record<string, unknown> = { type: "string" };
        for (let level = 0; level < 20; level++) {
            deep = { properties: { n: deep } };
        }
        const longest = modelPaths(deep).at(-1)?.path ?? "";
        assert.equal(longest.split(".").length, 12);
    });
});

describe("findDataBindingAt", () => {
    const layout = JSON.stringify(
        {
            data: {
                layout: [
                    {
                        id: "a",
                        type: "Custom",
                        tagName: "custom-x",
                        dataModelBindings: {
                            simpleBinding: "metadata.ftbId",
                            data: { dataType: "Other", field: "other.path" },
                            plain: { field: "plain.path" },
                            list: ["in.list"],
                            deep: { group: { field: "too.deep" } }
                        },
                        resourceBindings: { title: "not.a.binding" }
                    },
                    { id: "b", type: "Custom", tagName: "custom-x", dataModelBindings: ["in.binding.array"] }
                ]
            }
        },
        null,
        4
    );
    const at = (quoted: string) => findDataBindingAt(parseJsonTree(layout), layout.indexOf(quoted) + 2);

    it("finds a plain binding's path", () => {
        const binding = at('"metadata.ftbId"');
        assert.equal(binding?.kind, "field");
        assert.equal(binding?.node.value, "metadata.ftbId");
        assert.equal(binding?.dataType, undefined);
    });

    it("finds an object binding's field with its data type, and its data type", () => {
        assert.deepEqual((({ kind, dataType }) => ({ kind, dataType }))(at('"other.path"')!), { kind: "field", dataType: "Other" });
        assert.equal(at('"plain.path"')?.dataType, undefined);
        assert.equal(at('"Other"')?.kind, "dataType");
    });

    it("ignores keys, other objects, arrays and deeper strings", () => {
        assert.equal(at('"simpleBinding"'), undefined);
        assert.equal(at('"not.a.binding"'), undefined);
        assert.equal(at('"in.list"'), undefined);
        assert.equal(at('"in.binding.array"'), undefined);
        assert.equal(at('"too.deep"'), undefined);
        assert.equal(findDataBindingAt(undefined, 0), undefined);
    });
});

describe("findDataBindings", () => {
    it("finds every path and data type in dataModelBindings, in document order, and nothing elsewhere", () => {
        const text = JSON.stringify({
            data: {
                layout: [
                    {
                        id: "a",
                        dataModelBindings: { simpleBinding: "a.b", data: { dataType: "Other", field: "c" } },
                        textResourceBindings: { title: "x.y" }
                    },
                    { id: "b", dataModelBindings: { list: ["not.a.binding"] } }
                ]
            }
        });
        assert.deepEqual(
            findDataBindings(parseJsonTree(text)).map((binding) => [binding.node.value, binding.kind, binding.dataType]),
            [
                ["a.b", "field", undefined],
                ["Other", "dataType", undefined],
                ["c", "field", "Other"]
            ]
        );
        assert.deepEqual(findDataBindings(undefined), []);
    });
});

describe("isUnknownPath", () => {
    const paths = [
        { path: "skjema", type: "object" },
        { path: "skjema.navn", type: "string" },
        { path: "skjema.adresse", type: "object" },
        { path: "eiendom", type: "list of object" },
        { path: "eiendom.nummer", type: "number" },
        { path: "eiendom.flag", type: "boolean" },
        { path: "eiendom.tall", type: "integer" },
        { path: "fri", type: "value" }
    ];

    it("knows the model's paths, with or without an index", () => {
        for (const path of ["skjema", "skjema.navn", "eiendom.nummer", "eiendom[0].nummer", "eiendom[{0}]"]) {
            assert.equal(isUnknownPath(path, paths), false, path);
        }
    });

    it("finds a first step the model does not have, a missing property of a followed section, and a step past a plain value", () => {
        for (const path of [
            "ukjent",
            "ukjent.navn",
            "skjema.ukjent",
            "skjema.ukjent.mer",
            "skjema.navn.mer",
            "eiendom[0].ukjent",
            "eiendom.nummer.x",
            "eiendom.flag.x",
            "eiendom.tall.x"
        ]) {
            assert.equal(isUnknownPath(path, paths), true, path);
        }
    });

    it("does not judge below a section the list does not follow, or under a value of no known type", () => {
        // skjema.adresse has no paths below it: a type met again on its own path, or the depth limit.
        assert.equal(isUnknownPath("skjema.adresse.gate", paths), false);
        assert.equal(isUnknownPath("fri.x", paths), false);
    });

    it("does not judge an empty path, or any path when the list reached its cap", () => {
        assert.equal(isUnknownPath("", paths), false);
        assert.equal(isUnknownPath("[0]", paths), false);
        const capped = Array.from({ length: 20000 }, (_, index) => ({ path: `p${index}`, type: "string" }));
        assert.equal(isUnknownPath("ukjent", capped), false);
        assert.equal(isUnknownPath("ukjent", capped.slice(1)), true);
    });
});

describe("layoutDataType", () => {
    const sets = JSON.stringify({ sets: [{ id: "form", dataType: "Main" }, { id: "pdf" }, "odd"] });
    const metadata = JSON.stringify({
        dataTypes: [{ id: "ref-data-as-pdf" }, { id: "Attachment", appLogic: {} }, { id: "Main", appLogic: { classRef: "Altinn.App.Models.Main" } }]
    });

    it("takes the layout set's data type from layout-sets.json", () => {
        assert.equal(layoutDataType("form", sets, metadata), "Main");
        assert.equal(layoutDataType("pdf", sets, metadata), undefined);
        assert.equal(layoutDataType("missing", sets, metadata), undefined);
        assert.equal(layoutDataType("form", undefined, metadata), undefined);
        assert.equal(layoutDataType("form", "{ broken", metadata), undefined);
    });

    it("takes the data type with a model class from applicationmetadata.json for an app without layout sets", () => {
        assert.equal(layoutDataType(undefined, sets, metadata), "Main");
        assert.equal(layoutDataType(undefined, undefined, JSON.stringify({ dataTypes: [{ id: "x" }] })), undefined);
        assert.equal(layoutDataType(undefined, undefined, undefined), undefined);
    });
});

describe("parseModel", () => {
    it("reads a JSON object and nothing else", () => {
        assert.deepEqual(parseModel('{ "a": 1 }'), { a: 1 });
        assert.equal(parseModel("[]"), undefined);
        assert.equal(parseModel("{ nope"), undefined);
        assert.equal(parseModel(undefined), undefined);
    });
});
