import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // The client's own env files (client/.env, .env.local, .env.[mode]...) decide VITE_* settings such as
  // VITE_API_URL. Vite normally lets a variable already in the terminal's environment win, and VS Code's terminal
  // loads the repo-root .env (server settings) into it, which silently pointed the client at the local API. So a
  // VITE_* value set in a client env file replaces the inherited one; inherited values still apply when no file sets
  // them (e.g. a CI build).
  const inherited = Object.keys(process.env).filter((key) => key.startsWith('VITE_'))
  const saved = Object.fromEntries(inherited.map((key) => [key, process.env[key]]))
  for (const key of inherited) delete process.env[key]
  const fromFiles = loadEnv(mode, process.cwd(), 'VITE_')
  for (const key of inherited) if (!(key in fromFiles)) process.env[key] = saved[key]

  return {
    plugins: [react(), tailwindcss()],
  }
})
