// The config tab: each layer read-only, and an editor for the global config.toml and the
// project's .agents/fleet.toml. A draft is checked (parsed with fleet's TOML reader, diffed)
// before Save is offered; Save runs `fleet config write`, which keeps <file>.bak.
import {
  atom,
  Button,
  Callout,
  CodeView,
  Collapsible,
  KeyValue,
  plugin,
  RadioGroup,
  read,
  Row,
  Select,
  set,
  Stack,
  Text,
  Textarea,
  update
} from 'orca'
import type { ConfigCheck, ConfigSave, ConfigView, Scope } from './protocol.ts'

export const scope = atom<Scope>('configScope', 'global')
export const draft = atom<string | null>(null)
export const checked = atom<{ text: string; result: ConfigCheck } | null>(null)
export const saved = atom<ConfigSave | null>(null)
export const configBusy = atom(false)
export const configError = atom<string | null>(null)
/** The defaults JSON is built only while its section is open (see panel.tsx). */
export const defaultsOpen = atom(false)

/** Sections a person usually adds; appended to the draft, then edited by hand. */
export const SNIPPETS: Record<string, { label: string; text: string }> = {
  margin: { label: 'Routing margin', text: '[routing]\nmargin = 0.05\n' },
  pin: { label: 'Pin a route', text: '[routes."implement"]\npin = ["claude"]\n' },
  deny: { label: 'Deny resources or models', text: '[deny]\nresources = []\nmodels = []\n' },
  tier: { label: 'Your plan (tier)', text: '[resources.claude]\ntier = "claude-max"\n' },
  roles: { label: 'Role to class', text: '[roles]\narchitecture-reviewer = "review"\n' }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function resetDraft(): void {
  set(draft, null)
  set(checked, null)
  set(saved, null)
  set(configError, null)
}

async function runCheck(text: string): Promise<void> {
  set(configBusy, true)
  set(configError, null)
  set(saved, null)
  try {
    const result = await plugin.request('fleet.config.check', { scope: read(scope), text })
    set(checked, { text, result })
  } catch (error) {
    set(configError, message(error))
  } finally {
    set(configBusy, false)
  }
}

async function runSave(text: string, reload: () => Promise<void>): Promise<void> {
  set(configBusy, true)
  set(configError, null)
  try {
    const result = await plugin.request('fleet.config.save', { scope: read(scope), text })
    set(saved, result)
    if (result.ok) {
      set(draft, null)
      set(checked, null)
      await reload()
    }
  } catch (error) {
    set(configError, message(error))
  } finally {
    set(configBusy, false)
  }
}

export function ConfigPanel({ config, hasProject, reload }: { config: ConfigView; hasProject: boolean; reload: () => Promise<void> }) {
  const which = read(scope)
  const layer = config.layers.find((l) => l.name === which)
  const defaults = config.layers.find((l) => l.name === 'defaults')
  const current = layer?.text ?? ''
  const text = read(draft) ?? current
  const check = read(checked)
  const fresh = check && check.text === text ? check.result : null
  const busy = read(configBusy)
  const error = read(configError)
  const result = read(saved)
  const editable = which === 'global' || hasProject
  return (
    <Stack gap="md">
      <RadioGroup
        label="Layer"
        orientation="horizontal"
        value={which}
        options={[
          { value: 'global', label: 'Global config.toml' },
          { value: 'project', label: 'Project fleet.toml', disabled: !hasProject }
        ]}
        onChange={(value) => {
          set(scope, value as Scope)
          resetDraft()
        }}
      />
      {layer ? (
        <KeyValue
          items={[
            { label: 'File', value: layer.file, code: true },
            { label: 'Exists', value: layer.exists ? 'yes' : 'no (Save creates it)' }
          ]}
        />
      ) : (
        <Text muted size="xs">Focus a local workspace to edit its project config.</Text>
      )}
      {layer?.errors?.length ? (
        <Callout tone="danger" title="The file on disk does not pass" icon="error">
          <Text size="xs">{layer.errors.join('\n')}</Text>
        </Callout>
      ) : null}
      {layer?.warnings?.length ? (
        <Callout tone="warning" title="Warnings" icon="warning">
          <Text size="xs">{layer.warnings.join('\n')}</Text>
        </Callout>
      ) : null}
      {editable && layer ? (
        <Stack gap="sm">
          <Select
            label="Add a section"
            placeholder="Add pin, deny, tier, margin or roles…"
            options={Object.entries(SNIPPETS).map(([value, s]) => ({ value, label: s.label }))}
            value=""
            onChange={(value) => {
              const snippet = SNIPPETS[value]
              if (!snippet) return
              update(draft, (d) => {
                const base = d ?? current
                return `${base}${base && !base.endsWith('\n') ? '\n' : ''}${base ? '\n' : ''}${snippet.text}`
              })
            }}
          />
          <Textarea label="TOML" value={text} rows={14} onChange={(value) => set(draft, value)} />
          <Row gap="xs" wrap>
            <Button icon="check" disabled={busy} onPress={() => runCheck(text)}>
              Check
            </Button>
            <Button
              icon="upload"
              tone="accent"
              variant="solid"
              disabled={busy || !fresh || !fresh.ok || !fresh.changed}
              tooltip="Check the draft first; Save keeps the old file as .bak"
              onPress={() => runSave(text, reload)}
            >
              Save
            </Button>
            <Button variant="ghost" icon="refresh" disabled={busy || read(draft) === null} onPress={resetDraft}>
              Discard draft
            </Button>
          </Row>
        </Stack>
      ) : null}
      {error ? (
        <Callout tone="danger" title="Config request failed" icon="error">
          <Text size="xs">{error}</Text>
        </Callout>
      ) : null}
      {fresh ? (
        <Stack gap="sm">
          {fresh.errors.length ? (
            <Callout tone="danger" title="Rejected: not saved" icon="error">
              <Text size="xs">{fresh.errors.join('\n')}</Text>
            </Callout>
          ) : (
            <Callout tone="success" title={fresh.changed ? 'Valid: review the diff, then Save' : 'Valid, and the same as the file'} icon="check">
              {fresh.warnings.length ? <Text size="xs">{fresh.warnings.join('\n')}</Text> : null}
            </Callout>
          )}
          {fresh.changed ? <CodeView label="Diff" code={fresh.diff} language="diff" maxHeight="md" /> : null}
        </Stack>
      ) : null}
      {result ? (
        result.ok ? (
          <Callout tone="success" title="Saved" icon="check">
            <Text size="xs">
              {result.file}
              {result.backup ? `\nPrevious version: ${result.backup}` : ''}
            </Text>
          </Callout>
        ) : (
          <Callout tone="danger" title="Not saved" icon="error">
            <Text size="xs">{result.errors.join('\n')}</Text>
          </Callout>
        )
      ) : null}
      <Collapsible
        title="Built-in defaults"
        description="Read-only; the files above layer on top"
        open={read(defaultsOpen)}
        onChange={(open) => set(defaultsOpen, open)}
      >
        {read(defaultsOpen) ? (
          <CodeView label="Defaults" code={JSON.stringify(defaults?.data ?? {}, null, 2)} language="json" maxHeight="lg" />
        ) : null}
      </Collapsible>
    </Stack>
  )
}
