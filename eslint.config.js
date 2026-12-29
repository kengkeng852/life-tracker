// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/**', 'docs/draft2/**', 'tools/**', 'dashboard/.next/**', 'dashboard/next-env.d.ts'],
  },
]);
