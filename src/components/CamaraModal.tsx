import { useEffect, useRef, useState } from 'react'

// Cámara dentro de la app. Con <input capture> el celular abre la app de cámara aparte y,
// en equipos con poca memoria (Android), el sistema cierra la PWA mientras tanto: al volver,
// la app arranca de cero y la foto se pierde. Aquí la foto se toma sin salir de la app.

interface ImageCaptureLike {
  takePhoto(): Promise<Blob>
}
declare global {
  interface Window {
    ImageCapture?: new (track: MediaStreamTrack) => ImageCaptureLike
  }
}

export function camaraDisponible(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext
}

async function fotoDesdeVideo(video: HTMLVideoElement): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  canvas.getContext('2d')?.drawImage(video, 0, 0)
  const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', 0.92))
  canvas.width = 0
  canvas.height = 0
  if (!blob) throw new Error('No se pudo capturar la foto')
  return blob
}

interface Props {
  /** Se llama con cada foto tomada; la cámara sigue abierta para tomar más. */
  onFoto: (file: File) => void
  onClose: () => void
  /** Si la cámara de la app no funciona, se ofrece abrir la del teléfono. */
  onUsarCamaraTelefono: () => void
}

export function CamaraModal({ onFoto, onClose, onUsarCamaraTelefono }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [estado, setEstado] = useState<'iniciando' | 'lista' | 'error'>('iniciando')
  const [error, setError] = useState<string | null>(null)
  const [tomando, setTomando] = useState(false)
  const [tomadas, setTomadas] = useState(0)
  const [flash, setFlash] = useState(false)

  useEffect(() => {
    let cancelado = false
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
      })
      .then(async stream => {
        if (cancelado) {
          stream.getTracks().forEach(t => t.stop())
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play().catch(() => undefined)
        setEstado('lista')
      })
      .catch((e: unknown) => {
        if (cancelado) return
        const nombre = e instanceof DOMException ? e.name : ''
        setError(
          nombre === 'NotAllowedError'
            ? 'No hay permiso para usar la cámara. Actívalo en los ajustes del navegador o usa la cámara del teléfono.'
            : 'No se pudo abrir la cámara dentro de la app.',
        )
        setEstado('error')
      })
    return () => {
      cancelado = true
      streamRef.current?.getTracks().forEach(t => t.stop())
      streamRef.current = null
    }
  }, [])

  async function tomarFoto() {
    const video = videoRef.current
    const track = streamRef.current?.getVideoTracks()[0]
    if (!video || !track || tomando) return
    setTomando(true)
    setFlash(true)
    setTimeout(() => setFlash(false), 150)
    try {
      let blob: Blob | null = null
      // takePhoto usa la resolución completa del sensor (mejor para leer la letra chica de la
      // guía); si el equipo no lo soporta o falla, se toma el cuadro del video.
      if (window.ImageCapture) {
        try {
          blob = await new window.ImageCapture(track).takePhoto()
        } catch {
          blob = null
        }
      }
      if (!blob || !blob.size) blob = await fotoDesdeVideo(video)
      const tipo = blob.type || 'image/jpeg'
      const ext = tipo === 'image/png' ? 'png' : 'jpg'
      onFoto(new File([blob], `guia-${Date.now()}.${ext}`, { type: tipo }))
      setTomadas(n => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo tomar la foto')
    } finally {
      setTomando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black flex flex-col" data-testid="camara-app">
      <div className="relative flex-1 min-h-0">
        <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 w-full h-full object-contain" />
        {flash && <div className="absolute inset-0 bg-white/70" />}
        {estado === 'iniciando' && (
          <p className="absolute inset-0 flex items-center justify-center text-white text-sm animate-pulse">
            Abriendo cámara…
          </p>
        )}
        {estado === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-white text-sm">{error}</p>
            <button type="button" onClick={onUsarCamaraTelefono} className="btn-primary btn-sm">
              Usar la cámara del teléfono
            </button>
          </div>
        )}
        {tomadas > 0 && (
          <span className="absolute top-3 left-3 rounded-full bg-black/60 text-white text-xs px-3 py-1">
            {tomadas} foto{tomadas !== 1 ? 's' : ''} tomada{tomadas !== 1 ? 's' : ''}
          </span>
        )}
      </div>
      {estado === 'lista' && error && <p className="text-center text-fault text-xs py-1 bg-black">{error}</p>}
      <div className="flex items-center justify-between gap-3 px-6 py-5 bg-black">
        <button type="button" onClick={onClose} className="text-white text-sm font-semibold w-20 text-left">
          {tomadas > 0 ? 'Listo' : 'Cancelar'}
        </button>
        <button
          type="button"
          onClick={() => void tomarFoto()}
          disabled={estado !== 'lista' || tomando}
          aria-label="Tomar foto"
          className="w-16 h-16 rounded-full border-4 border-white bg-white/20 active:bg-white/60 disabled:opacity-40"
        />
        <button
          type="button"
          onClick={onUsarCamaraTelefono}
          className="text-white/70 text-[11px] w-20 text-right leading-tight"
        >
          Cámara del teléfono
        </button>
      </div>
    </div>
  )
}
