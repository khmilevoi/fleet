// A minimal TOML reader for fleet's config files.
// Supports: comments, [tables] and [dotted."quoted".tables], [[arrays of tables]],
// bare/quoted/dotted keys, basic and literal strings, integers, floats, booleans,
// arrays (multi-line, nested) and inline tables. Not supported: multi-line strings,
// dates (read as bare strings are rejected). Enough for hand-written config files.

function parseToml(text, source = 'TOML') {
  const root = {}
  let current = root
  const state = { text: text.replace(/\r\n/g, '\n'), pos: 0, source }

  while (true) {
    skipWhitespaceAndComments(state, true)
    if (state.pos >= state.text.length) break
    const char = state.text[state.pos]
    if (char === '[') {
      const isArray = state.text[state.pos + 1] === '['
      state.pos += isArray ? 2 : 1
      skipInlineWhitespace(state)
      const keys = readKeyPath(state)
      skipInlineWhitespace(state)
      expect(state, isArray ? ']]' : ']')
      current = isArray ? openArrayTable(root, keys, state) : openTable(root, keys, state)
    } else {
      const keys = readKeyPath(state)
      skipInlineWhitespace(state)
      expect(state, '=')
      skipInlineWhitespace(state)
      const value = readValue(state)
      assignKey(current, keys, value, state)
    }
    endOfLine(state)
  }

  return root
}

function fail(state, message) {
  const line = state.text.slice(0, state.pos).split('\n').length
  throw new Error(`${state.source}:${line}: ${message}`)
}

function expect(state, token) {
  if (!state.text.startsWith(token, state.pos)) {
    fail(state, `expected "${token}"`)
  }
  state.pos += token.length
}

function skipInlineWhitespace(state) {
  while (state.text[state.pos] === ' ' || state.text[state.pos] === '\t') {
    state.pos += 1
  }
}

function skipWhitespaceAndComments(state, newlines) {
  while (state.pos < state.text.length) {
    const char = state.text[state.pos]
    if (char === ' ' || char === '\t' || (newlines && char === '\n')) {
      state.pos += 1
    } else if (char === '#') {
      while (state.pos < state.text.length && state.text[state.pos] !== '\n') {
        state.pos += 1
      }
    } else {
      break
    }
  }
}

function endOfLine(state) {
  skipWhitespaceAndComments(state, false)
  if (state.pos < state.text.length && state.text[state.pos] !== '\n') {
    fail(state, 'unexpected text after value')
  }
}

function readKeyPath(state) {
  const keys = [readKey(state)]
  skipInlineWhitespace(state)
  while (state.text[state.pos] === '.') {
    state.pos += 1
    skipInlineWhitespace(state)
    keys.push(readKey(state))
    skipInlineWhitespace(state)
  }
  return keys
}

function readKey(state) {
  const char = state.text[state.pos]
  if (char === '"') return readBasicString(state)
  if (char === "'") return readLiteralString(state)
  const match = /^[A-Za-z0-9_-]+/.exec(state.text.slice(state.pos))
  if (!match) fail(state, 'expected a key')
  state.pos += match[0].length
  return match[0]
}

function readBasicString(state) {
  state.pos += 1
  let out = ''
  while (true) {
    if (state.pos >= state.text.length || state.text[state.pos] === '\n') {
      fail(state, 'unterminated string')
    }
    const char = state.text[state.pos]
    if (char === '"') {
      state.pos += 1
      return out
    }
    if (char === '\\') {
      const next = state.text[state.pos + 1]
      const escapes = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' }
      if (next in escapes) {
        out += escapes[next]
        state.pos += 2
      } else if (next === 'u' || next === 'U') {
        const length = next === 'u' ? 4 : 8
        const hex = state.text.slice(state.pos + 2, state.pos + 2 + length)
        if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== length) fail(state, 'bad unicode escape')
        out += String.fromCodePoint(parseInt(hex, 16))
        state.pos += 2 + length
      } else {
        fail(state, `bad escape \\${next}`)
      }
    } else {
      out += char
      state.pos += 1
    }
  }
}

function readLiteralString(state) {
  state.pos += 1
  const end = state.text.indexOf("'", state.pos)
  const newline = state.text.indexOf('\n', state.pos)
  if (end === -1 || (newline !== -1 && newline < end)) fail(state, 'unterminated string')
  const out = state.text.slice(state.pos, end)
  state.pos = end + 1
  return out
}

function readValue(state) {
  const char = state.text[state.pos]
  if (char === '"') {
    if (state.text.startsWith('"""', state.pos)) fail(state, 'multi-line strings are not supported')
    return readBasicString(state)
  }
  if (char === "'") {
    if (state.text.startsWith("'''", state.pos)) fail(state, 'multi-line strings are not supported')
    return readLiteralString(state)
  }
  if (char === '[') return readArray(state)
  if (char === '{') return readInlineTable(state)
  const match = /^[^\s,\]}#]+/.exec(state.text.slice(state.pos))
  if (!match) fail(state, 'expected a value')
  const raw = match[0]
  state.pos += raw.length
  if (raw === 'true') return true
  if (raw === 'false') return false
  const numeric = raw.replace(/_/g, '')
  if (/^[+-]?\d+$/.test(numeric)) return Number.parseInt(numeric, 10)
  if (/^[+-]?(\d+\.\d+|\d+(\.\d+)?[eE][+-]?\d+)$/.test(numeric)) return Number.parseFloat(numeric)
  if (/^[+-]?(inf|nan)$/.test(raw)) return raw.endsWith('inf') ? (raw[0] === '-' ? -Infinity : Infinity) : NaN
  return fail(state, `unsupported value "${raw}"`)
}

function readArray(state) {
  state.pos += 1
  const out = []
  while (true) {
    skipWhitespaceAndComments(state, true)
    if (state.text[state.pos] === ']') {
      state.pos += 1
      return out
    }
    out.push(readValue(state))
    skipWhitespaceAndComments(state, true)
    if (state.text[state.pos] === ',') {
      state.pos += 1
    } else if (state.text[state.pos] !== ']') {
      fail(state, 'expected "," or "]" in array')
    }
  }
}

function readInlineTable(state) {
  state.pos += 1
  const out = {}
  skipInlineWhitespace(state)
  if (state.text[state.pos] === '}') {
    state.pos += 1
    return out
  }
  while (true) {
    skipInlineWhitespace(state)
    const keys = readKeyPath(state)
    skipInlineWhitespace(state)
    expect(state, '=')
    skipInlineWhitespace(state)
    assignKey(out, keys, readValue(state), state)
    skipInlineWhitespace(state)
    if (state.text[state.pos] === ',') {
      state.pos += 1
    } else if (state.text[state.pos] === '}') {
      state.pos += 1
      return out
    } else {
      fail(state, 'expected "," or "}" in inline table')
    }
  }
}

function isTable(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function descend(table, key, state) {
  if (!(key in table)) table[key] = {}
  let next = table[key]
  if (Array.isArray(next)) next = next[next.length - 1]
  if (!isTable(next)) fail(state, `key "${key}" is not a table`)
  return next
}

function openTable(root, keys, state) {
  let table = root
  for (const key of keys) table = descend(table, key, state)
  return table
}

function openArrayTable(root, keys, state) {
  let table = root
  for (const key of keys.slice(0, -1)) table = descend(table, key, state)
  const last = keys[keys.length - 1]
  if (!(last in table)) table[last] = []
  if (!Array.isArray(table[last])) fail(state, `key "${last}" is not an array of tables`)
  const entry = {}
  table[last].push(entry)
  return entry
}

function assignKey(table, keys, value, state) {
  let target = table
  for (const key of keys.slice(0, -1)) target = descend(target, key, state)
  const last = keys[keys.length - 1]
  if (last in target) fail(state, `duplicate key "${last}"`)
  target[last] = value
}

module.exports = { parseToml }
