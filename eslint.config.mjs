import { defineConfig } from "eslint/config";
import globals from "globals";
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default defineConfig([
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ["**/*.{ts,mts,js,mjs}"],
        languageOptions: { globals: { ...globals.node } },
        rules: {
            // Node strips the types from the sources when it runs the tests, so an import used only as a type has to say so.
            "@typescript-eslint/consistent-type-imports": "error",
            "sort-imports": [
                "error",
                {
                    allowSeparatedGroups: true
                }
            ]
        }
    },
    {
        // The GitHub Pages site's script runs in the browser.
        files: ["site/**/*.js"],
        languageOptions: { globals: { ...globals.browser } }
    },
    {
        ignores: ["out/**", "node_modules/"]
    }
]);
