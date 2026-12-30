import { defineConfig, type Plugin } from "vite";

// three ships its GLSL with comments and indentation, which the JS
// minifier leaves alone. Newlines stay: preprocessor lines need them.
const stripThreeGlsl: Plugin = {
  name: "strip-three-glsl",
  apply: "build",
  transform(code, id) {
    if (!/\/three\/(build|examples)\//.test(id)) return null;
    const out = code.replace(/\/\* glsl \*\/\s*`[^`]*`/g, (glsl) =>
      glsl
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "")
        .replace(/[ \t]+/g, " ")
        .replace(/\s*\n\s*/g, "\n"),
    ).replace(/\\n(\\t)+/g, "\\n");
    return { code: out, map: null };
  },
};

export default defineConfig({
  base: "./",
  plugins: [stripThreeGlsl],
});
