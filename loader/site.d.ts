export function startTelemetry(options: {
  host: string
  app: string
  ingestUrl: string
  anonKey: string
  release?: string
  resolveRoute?: (pathname: string) => string
  enabledInDev?: boolean
}): void
