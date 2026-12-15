#!/usr/bin/env node
const { main } = require('../src/cli')

main().then((code) => {
  process.exitCode = code
}, (error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
