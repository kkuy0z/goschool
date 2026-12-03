module.exports = [
  {
    ignores: ["node_modules/**", "coverage/**", "dist/**"],
  },
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
    },
    rules: {
      "no-unexpected-multiline": "error",
      "no-unreachable": "error",
      "valid-typeof": "error",
      "no-constant-binary-expression": "error",
    },
  },
];
