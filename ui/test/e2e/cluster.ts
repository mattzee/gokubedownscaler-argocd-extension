// The local cluster the end-to-end tests use. e2e-setup/Makefile sets both; these are for
// runs started without make, such as from VS Code's Test Explorer.
export const KUBE_CONTEXT = process.env.KUBE_CONTEXT || 'docker-desktop';
export const ARGO_URL = process.env.ARGO_URL || (KUBE_CONTEXT.startsWith('kind-') ? 'https://localhost:8443' : 'https://localhost');
