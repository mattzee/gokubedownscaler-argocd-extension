// The annotation contract with GoKubeDownscaler and Argo CD.
export const ANN = {
    enabled: 'namespace-pause/enabled',
    // The opt-in's name before the pause rename, still read for one release.
    enabledLegacy: 'environment-parking/enabled',
    uptime: 'downscaler/uptime',
    // The downscaler's other ways to set hours. This extension doesn't read them.
    downtime: 'downscaler/downtime',
    upscalePeriod: 'downscaler/upscale-period',
    downscalePeriod: 'downscaler/downscale-period',
    forceUptime: 'downscaler/force-uptime',
    forceDowntime: 'downscaler/force-downtime',
    originalReplicas: 'downscaler/original-replicas',
    tracking: 'argocd.argoproj.io/tracking-id',
    hibernation: 'cnpg.io/hibernation'
} as const;

export type Annotations = Record<string, string>;

// Opted in to pause under the new annotation or the old one.
export const pauseEnabled = (ann: Annotations): boolean => ann[ANN.enabled] === 'true' || ann[ANN.enabledLegacy] === 'true';
