import { db, uid } from './db'

const MAX = { low: 800, medium: 1280, high: 2000 } as const

/** Resize + store an image; returns its name and aspect ratio (width/height, as 암기짱 stores it). */
export async function saveImage(file: Blob, quality: keyof typeof MAX): Promise<{ name: string; ratio: number }> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, MAX[quality] / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale)
  const h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
  const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', quality === 'high' ? 0.9 : 0.82))
  const name = `${uid()}-app-${Math.floor(Date.now() / 1000)}.jpg`
  await db.images.put({ name, blob, updatedAt: Date.now() })
  return { name, ratio: w / h }
}
