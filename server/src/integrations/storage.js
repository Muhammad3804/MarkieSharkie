import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { v2 as cloudinary } from 'cloudinary'
import { env } from '../config/env.js'

// File storage behind a small interface (docs/architecture.md "IFileStorage"), so S3 or Cloudinary can replace the
// local disk later without touching the services:
//   save(buffer, { folder, ext }) -> { key, url }      key = 'venues/owner-<id>/<random>.jpg', url = '/uploads/<key>'
//   read(key) -> Buffer
//   remove(key)
//   move(fromKey, toKey) -> rename (quarantining an AI-rejected photo, srs-alignment #42)
//   urlFor(key) -> '/uploads/<key>' (relative; the API adds its origin when it answers)
// File names are 128 random bits, never the uploader's name, so they can't be guessed or collide.

export const DEFAULT_UPLOADS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads')
const SAFE_KEY = /^[a-z0-9][a-z0-9/_-]*\.(jpg|png|pdf|glb|webp)$/

export function createLocalStorage(root = env.uploadsDir || DEFAULT_UPLOADS_DIR) {
  const resolveKey = (key) => {
    if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error('invalid storage key')
    return path.join(root, key)
  }
  return {
    root,
    urlFor: (key) => `/uploads/${key}`,
    async save(buffer, { folder, ext }) {
      const key = `${folder}/${crypto.randomBytes(16).toString('hex')}.${ext}`
      const file = resolveKey(key)
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, buffer, { flag: 'wx' })
      return { key, url: `/uploads/${key}` }
    },
    read: (key) => fs.readFile(resolveKey(key)),
    async remove(key) {
      await fs.rm(resolveKey(key), { force: true })
    },
    async move(fromKey, toKey) {
      const target = resolveKey(toKey)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.rename(resolveKey(fromKey), target)
    },
  }
}

// Cloudinary (deployed: Render's disk is wiped on every deploy). Same keys and the same /uploads/<key> URLs in the
// database, so nothing else changes: GET /uploads/<key> redirects to the file on Cloudinary (app.js). Images are
// Cloudinary 'image' resources, other files (PDF floor plans, GLB walkthroughs) 'raw'. Dispute evidence and
// quarantined photos are 'private' (no public URL); the API reads them with a signed, short-lived download link.
const IMAGE_EXTS = new Set(['jpg', 'png', 'webp'])
export function createCloudinaryStorage(url = env.cloudinaryUrl) {
  const m = /^cloudinary:\/\/([^:]+):([^@]+)@([\w-]+)$/.exec(url)
  if (!m) throw new Error('CLOUDINARY_URL must look like cloudinary://key:secret@cloud')
  cloudinary.config({ api_key: m[1], api_secret: m[2], cloud_name: m[3], secure: true })
  const describe = (key) => {
    if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error('invalid storage key')
    const ext = key.slice(key.lastIndexOf('.') + 1)
    const image = IMAGE_EXTS.has(ext)
    return {
      ext,
      resourceType: image ? 'image' : 'raw',
      publicId: image ? key.slice(0, -(ext.length + 1)) : key,
      type: key.startsWith('disputes/') || key.startsWith('quarantine/') ? 'private' : 'upload',
    }
  }
  const deliveryUrl = (key) => {
    const d = describe(key)
    return cloudinary.url(d.publicId, {
      resource_type: d.resourceType,
      type: 'upload',
      secure: true,
      format: d.resourceType === 'image' ? d.ext : undefined,
    })
  }
  const upload = (buffer, d) =>
    new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          public_id: d.publicId,
          resource_type: d.resourceType,
          type: d.type,
          overwrite: false,
          format: d.resourceType === 'image' ? d.ext : undefined,
        },
        (err, result) => (err ? reject(new Error(`cloudinary: ${err.message}`)) : resolve(result)),
      )
      stream.end(buffer)
    })
  return {
    root: null,
    kind: 'cloudinary',
    urlFor: (key) => `/uploads/${key}`,
    deliveryUrl,
    async save(buffer, { folder, ext }) {
      const key = `${folder}/${crypto.randomBytes(16).toString('hex')}.${ext}`
      await upload(buffer, describe(key))
      return { key, url: `/uploads/${key}` }
    },
    async read(key) {
      const d = describe(key)
      const link =
        d.type === 'private'
          ? cloudinary.utils.private_download_url(d.publicId, d.resourceType === 'image' ? d.ext : '', {
              resource_type: d.resourceType,
              type: 'private',
              expires_at: Math.floor(Date.now() / 1000) + 120,
            })
          : deliveryUrl(key)
      const res = await fetch(link, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`cloudinary: file not found (${res.status})`)
      return Buffer.from(await res.arrayBuffer())
    },
    async remove(key) {
      const d = describe(key)
      await cloudinary.uploader.destroy(d.publicId, { resource_type: d.resourceType, type: d.type, invalidate: true })
    },
    async move(fromKey, toKey) {
      const from = describe(fromKey)
      const to = describe(toKey)
      await cloudinary.uploader.rename(from.publicId, to.publicId, {
        resource_type: from.resourceType,
        type: from.type,
        to_type: to.type,
        overwrite: false,
        invalidate: true,
      })
    },
  }
}

// Seed photos (npm run seed) are the client's own image files (client/src/assets): '/uploads/seed/gallery-hall-1.webp'
// is client/src/assets/gallery/hall-1.webp (db/seeds/catalog.js names them so). The API serves them from there when
// the uploads folder doesn't have a copy (e.g. on Render), so a deployed API needs no seed upload.
export const CLIENT_ASSETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../client/src/assets',
)
let seedIndex = null
export async function seedAssetPath(name) {
  if (!seedIndex) {
    seedIndex = new Map()
    const walk = async (dir, rel) => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const r = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) await walk(path.join(dir, entry.name), r)
        else seedIndex.set(r.replace(/\//g, '-'), path.join(dir, entry.name))
      }
    }
    await walk(CLIENT_ASSETS_DIR, '')
  }
  return seedIndex.get(name) ?? null
}

let storage = env.cloudinaryUrl ? createCloudinaryStorage() : createLocalStorage()
export const getStorage = () => storage
// Tests point storage at a temp folder.
export function setStorage(next) {
  storage = next
}

// '/uploads/venues/x.jpg' -> 'venues/x.jpg' (null for anything else).
export function keyFromUrl(url) {
  return typeof url === 'string' && url.startsWith('/uploads/') ? url.slice('/uploads/'.length) : null
}
