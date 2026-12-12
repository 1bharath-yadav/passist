// QAA's launcher imports ./app/bootstrap.mjs, which builds the Gateway with
// defaults. Redirect that import to our bootstrap so the vendored
// submodule stays unmodified, and redirect skill-library.mjs to skip blocking git clones.
import { registerHooks } from 'node:module'
import { cleanStaleGatewayLease } from '../src/agent/index.mjs'

const BOOTSTRAP_TARGET = /\/server\/src\/app\/bootstrap\.mjs$/
const BOOTSTRAP_OURS = new URL('./bootstrap.mjs', import.meta.url).href

const SKILLS_TARGET = /\/shared\/skill-library\.mjs$/
const SKILLS_OURS = new URL('./skill-library.mjs', import.meta.url).href

// Clean up any stale lock left by a previous crash or recycled PID before the gateway checks it.
await cleanStaleGatewayLease().catch(error => {
  console.warn('passist: could not inspect gateway lease:', error.message)
})

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context)
    if (BOOTSTRAP_TARGET.test(resolved.url)) {
      return { ...resolved, url: BOOTSTRAP_OURS, shortCircuit: true }
    }
    if (SKILLS_TARGET.test(resolved.url)) {
      return { ...resolved, url: SKILLS_OURS, shortCircuit: true }
    }
    return resolved
  },
})
