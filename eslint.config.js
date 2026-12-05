import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import sonarjs from "eslint-plugin-sonarjs";
import unicorn from "eslint-plugin-unicorn";
import security from "eslint-plugin-security";
import globals from "globals";

export default tseslint.config(
  // .semgrep/ holds a semgrep rule's planted cases, which break the rules on purpose.
  { ignores: ["dist/", "node_modules/", "coverage/", ".scratch/", ".claude/", ".semgrep/", "docs/", ".remember/"] },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  sonarjs.configs.recommended,
  unicorn.configs.recommended,
  security.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // The DOM and Playwright use null widely.
      "unicorn/no-null": "off",
      "unicorn/prevent-abbreviations": "off",
      "unicorn/name-replacements": "off",
      // Index access is bounds-checked by noUncheckedIndexedAccess instead.
      "security/detect-object-injection": "off",
      "unicorn/single-line-block-comment-style": "off",
      "unicorn/no-asterisk-prefix-in-documentation-comments": "off",
      "unicorn/consistent-boolean-name": "off",
      // The browser entry points ship as plain ES2020 bundles.
      "unicorn/prefer-iterator-to-array": "off",
    },
  },
  {
    // Tests drive real browsers and servers through shared fixtures set up in hooks.
    files: ["test/**/*.ts"],
    rules: {
      "unicorn/no-await-expression-member": "off",
      "unicorn/max-nested-calls": "off",
      "unicorn/no-top-level-assignment-in-function": "off",
      "unicorn/no-unnecessary-parameters": "off",
      // A test server on the loopback interface, and the pacing of real input.
      "sonarjs/no-clear-text-protocols": "off",
      "sonarjs/no-fixed-wait-in-tests": "off",
      "security/detect-non-literal-fs-filename": "off",
      "sonarjs/code-eval": "off",
    },
  },
  {
    files: ["**/*.js"],
    ...tseslint.configs.disableTypeChecked,
  },
);
