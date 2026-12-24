const path = require("path");

// Output path mirrors the other Argo CD extensions (rollout, ephemeral-access,
// metrics). The directory name "extension-parking.js" is what
// argocd-extension-installer's EXTENSION_JS_VARS looks for; the file inside it
// is served by argocd-server, whose base name must match ^extension(.*)\.js$.
const EXT_NAME = "parking";

module.exports = (_env, argv) => {
  const isProd = argv.mode === "production";
  return {
    entry: "./src/index.tsx",
    output: {
      path: path.resolve(__dirname, "dist", "resources", `extension-${EXT_NAME}.js`),
      filename: `extensions-${EXT_NAME}.js`,
      // Assign the bundle to window.tmp.extensions, matching the other Argo CD
      // extensions. Nothing reads this global; the extension registers itself
      // through window.extensionsAPI when it loads.
      libraryTarget: "window",
      library: ["tmp", "extensions"],
    },
    // React and ReactDOM are globals Argo CD provides. Never bundle them.
    externals: {
      react: "React",
      "react-dom": "ReactDOM",
    },
    module: {
      rules: [
        {
          test: /\.tsx?$/,
          loader: "ts-loader",
          exclude: /node_modules/,
          // Type-check on build so `npm run build` also validates types. The
          // root tsconfig sets noEmit for `npm run typecheck`; the build config
          // overrides it so ts-loader can emit for webpack.
          options: { configFile: "tsconfig.build.json" },
        },
      ],
    },
    resolve: {
      extensions: [".ts", ".tsx", ".js"],
    },
    devtool: isProd ? false : "source-map",
    performance: {
      // The bundle must stay under 60 KB, as every Argo CD page loads it.
      maxAssetSize: 60 * 1024,
      maxEntrypointSize: 60 * 1024,
      hints: isProd ? "error" : false,
    },
  };
};
