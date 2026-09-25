// Entry point for the environment-parking extension.
//
// Argo CD 3.3-3.4 concatenate every extension file raw into one script, so a
// throw at load time would break every extension loaded after this one. Nothing
// here may throw. Registration is added in a later step; this file exists now so
// the build produces the conventional output path.
//
// The extension runs on React 16 (Argo CD 3.3-3.4) and React 19 (3.5). It never
// bundles React: `React` and `ReactDOM` come from the globals Argo provides.

export {};
