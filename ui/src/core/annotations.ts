// The annotation contract with GoKubeDownscaler and Argo CD.
export const ANN = {
    enabled: 'environment-parking/enabled',
    uptime: 'downscaler/uptime',
    forceUptime: 'downscaler/force-uptime',
    forceDowntime: 'downscaler/force-downtime',
    originalReplicas: 'downscaler/original-replicas',
    tracking: 'argocd.argoproj.io/tracking-id',
    hibernation: 'cnpg.io/hibernation'
} as const;

export type Annotations = Record<string, string>;
