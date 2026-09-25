import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
    {ignores: ['dist/', 'node_modules/']},
    // Application source: browser globals, typed rules, react-hooks.
    {
        files: ['src/**/*.{ts,tsx}'],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        languageOptions: {
            globals: {...globals.browser, React: 'readonly', ReactDOM: 'readonly'}
        },
        plugins: {'react-hooks': reactHooks},
        rules: {
            ...reactHooks.configs.recommended.rules
        }
    },
    // Unit tests: run by Vitest in Node.
    {
        files: ['test/**/*.ts'],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        languageOptions: {
            globals: globals.node
        }
    },
    // webpack config: Node CommonJS.
    {
        files: ['webpack.config.js'],
        extends: [js.configs.recommended],
        languageOptions: {
            globals: globals.node,
            sourceType: 'commonjs'
        }
    },
    // ESM config files: Node globals, module syntax (the default).
    {
        files: ['eslint.config.mjs', 'vitest.config.mjs'],
        extends: [js.configs.recommended],
        languageOptions: {
            globals: globals.node
        }
    }
);
