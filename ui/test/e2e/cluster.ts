// The local cluster the end-to-end tests use. e2e-setup/Makefile sets both; these are for
// runs started without make, such as from VS Code's Test Explorer.
export const KUBE_CONTEXT = process.env.KUBE_CONTEXT || 'docker-desktop';
export const ARGO_URL = process.env.ARGO_URL || (KUBE_CONTEXT.startsWith('kind-') ? 'https://localhost:8443' : 'https://localhost');

// How many small demos there are, and the name of each: pause-demo-upstream, then
// pause-demo-upstream-2 and so on.
export const SMALL_DEMOS = Number(process.env.SMALL_DEMOS || 6);
export const smallDemo = (index: number) => (index ? `pause-demo-upstream-${index + 1}` : 'pause-demo-upstream');
