// The few Node built-ins the worker uses. The Orca typings carry no Node types and the plugin
// has no dependencies, so these declarations stand in for @types/node.
declare module 'node:child_process' {
  interface ChildProcess {
    stdout: { on(event: 'data', listener: (chunk: { toString(): string }) => void): void } | null
    stderr: { on(event: 'data', listener: (chunk: { toString(): string }) => void): void } | null
    on(event: 'error', listener: (error: Error & { code?: string }) => void): this
    on(event: 'close', listener: (code: number | null) => void): this
    kill(): boolean
  }
  export function spawn(
    command: string,
    args: readonly string[],
    options: { cwd?: string; env?: Record<string, string | undefined>; windowsHide?: boolean; stdio?: unknown }
  ): ChildProcess
}

declare module 'node:fs/promises' {
  export function mkdtemp(prefix: string): Promise<string>
  export function writeFile(file: string, data: string): Promise<void>
  export function rm(target: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
}

declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(file: string): string
  export function basename(file: string): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}

declare const process: {
  env: Record<string, string | undefined>
  execPath: string
  platform: string
  versions: Record<string, string | undefined>
}
