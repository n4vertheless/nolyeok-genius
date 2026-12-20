// Premium-style extras: voice recording on a card, and a handwriting pad saved as an image (so it also exports to .memk).
import { Icon } from './icons'
import { useEffect, useRef, useState } from 'react'
import { db, uid } from './db'
import { t } from './i18n'

export function useMediaUrl(name?: string) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!name) return setUrl(undefined)
    let u: string | undefined
    db.images.get(name).then((r) => r && setUrl((u = URL.createObjectURL(r.blob))))
    return () => void (u && URL.revokeObjectURL(u))
  }, [name])
  return url
}

export function PlayButton({ name }: { name?: string }) {
  const url = useMediaUrl(name)
  const ref = useRef<HTMLAudioElement>(null)
  if (!name || !url) return null
  return (
    <>
      <button className="icon-btn sm" title={t('녹음 듣기')} onClick={(e) => { e.stopPropagation(); ref.current!.currentTime = 0; ref.current!.play() }}><Icon name="mic" size={20} /></button>
      <audio ref={ref} src={url} preload="none" />
    </>
  )
}

export function Recorder({ value, onChange }: { value?: string; onChange: (name?: string) => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null)
  const [secs, setSecs] = useState(0)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!rec) return
    const tm = setInterval(() => setSecs((s) => s + 1), 1000)
    return () => clearInterval(tm)
  }, [rec])
  const start = async () => {
    setErr('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
      const chunks: Blob[] = []
      r.ondataavailable = (e) => chunks.push(e.data)
      r.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop())
        const blob = new Blob(chunks, { type: r.mimeType || 'audio/webm' })
        const name = `${uid()}-app-${Math.floor(Date.now() / 1000)}.${blob.type.includes('mp4') ? 'm4a' : 'webm'}`
        await db.images.put({ name, blob, updatedAt: Date.now() })
        onChange(name)
      }
      r.start()
      setSecs(0)
      setRec(r)
    } catch (e) {
      setErr((e as Error).message)
    }
  }
  return (
    <div className="btns">
      {rec ? (
        <button className="danger-text" onClick={() => { rec.stop(); setRec(null) }}>■ {t('녹음 중지')} {secs}s</button>
      ) : (
        <>
          <button onClick={start}>🎙 {value ? t('다시 녹음') : t('음성 녹음')}</button>
          <label className="btn-like">
            ♪ {t('음성 파일')}
            <input type="file" hidden accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.webm,.flac,.amr,.3gp" onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              if (f.size > 30 * 1024 * 1024) { setErr(t('파일이 너무 커')); return }
              const ext = (f.name.split('.').pop() || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '')
              const name = `${uid()}-file-${Math.floor(Date.now() / 1000)}.${ext}`
              await db.images.put({ name, blob: f, updatedAt: Date.now() })
              onChange(name)
            }} />
          </label>
        </>
      )}
      {value && !rec && <PlayButton name={value} />}
      {value && !rec && <button className="icon-btn sm" onClick={() => onChange(undefined)}>✕</button>}
      {err && <span className="danger-text small">{err}</span>}
    </div>
  )
}

const COLORS = ['#111111', '#d63031', '#0b5ed7', '#1e9e5a', '#f0a500']

/** Handwriting / drawing pad. Saves a PNG and returns {name, ratio} like a photo. */
export function DrawPad({ close, save }: { close: () => void; save: (r: { name: string; ratio: number }) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [color, setColor] = useState(COLORS[0])
  const [size, setSize] = useState(4)
  const [eraser, setEraser] = useState(false)
  const history = useRef<ImageData[]>([])
  useEffect(() => {
    const c = ref.current!
    const r = c.getBoundingClientRect()
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    c.width = r.width * dpr
    c.height = r.height * dpr
    const ctx = c.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, r.width, r.height)
  }, [])
  const ctx = () => ref.current!.getContext('2d')!
  const last = useRef<{ x: number; y: number } | null>(null)
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pressure || 0.5 }
  }
  const down = (e: React.PointerEvent) => {
    ref.current!.setPointerCapture(e.pointerId)
    const c = ref.current!
    history.current.push(ctx().getImageData(0, 0, c.width, c.height))
    if (history.current.length > 30) history.current.shift()
    last.current = pos(e)
  }
  const move = (e: React.PointerEvent) => {
    if (!last.current) return
    const p = pos(e)
    const g = ctx()
    g.strokeStyle = eraser ? '#fff' : color
    g.lineWidth = (eraser ? size * 5 : size) * (e.pointerType === 'pen' ? 0.6 + p.p : 1)
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.beginPath()
    g.moveTo(last.current.x, last.current.y)
    g.lineTo(p.x, p.y)
    g.stroke()
    last.current = p
  }
  const up = () => (last.current = null)
  const undo = () => {
    const d = history.current.pop()
    if (d) ctx().putImageData(d, 0, 0)
  }
  const done = async () => {
    const c = ref.current!
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))
    const name = `${uid()}-app-${Math.floor(Date.now() / 1000)}.png`
    await db.images.put({ name, blob, updatedAt: Date.now() })
    save({ name, ratio: c.width / c.height })
    close()
  }
  return (
    <div className="scrim" onClick={(e) => e.stopPropagation()}>
      <div className="drawpad">
        <header className="bar">
          <button className="icon-btn" onClick={close}>✕</button>
          <h1 className="grow">{t('손글씨')}</h1>
          <button onClick={undo}>↶</button>
          <button className="primary" onClick={done}>{t('저장')}</button>
        </header>
        <div className="pad-tools">
          {COLORS.map((c) => (
            <button key={c} className={`swatch ${!eraser && color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => { setColor(c); setEraser(false) }} />
          ))}
          <button className={eraser ? 'on' : ''} onClick={() => setEraser(!eraser)}>{t('지우개')}</button>
          <input type="range" min={2} max={14} value={size} onChange={(e) => setSize(+e.target.value)} />
        </div>
        <canvas ref={ref} className="canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      </div>
    </div>
  )
}
