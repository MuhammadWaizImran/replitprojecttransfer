import { useState, useRef, useEffect, useCallback } from "react"
import { useLocation } from "wouter"
import { Mic, MicOff, ArrowLeft, ChevronRight, Zap } from "lucide-react"

type JarvisAction = {
  action: "speak" | "open_url" | "create_file" | "search"
  url?: string
  filename?: string
  content?: string
  query?: string
  message: string
}

type LogEntry = {
  id: number
  type: "user" | "jarvis" | "action"
  text: string
  ts: string
}

function downloadFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

function executeAction(action: JarvisAction) {
  switch (action.action) {
    case "open_url":
      if (action.url) window.open(action.url, "_blank", "noopener")
      break
    case "search":
      if (action.query)
        window.open(`https://google.com/search?q=${encodeURIComponent(action.query)}`, "_blank", "noopener")
      break
    case "create_file":
      if (action.filename && action.content !== undefined)
        downloadFile(action.filename, action.content)
      break
    default:
      break
  }
}

function actionLabel(action: JarvisAction): string {
  switch (action.action) {
    case "open_url":
      return `Opening ${action.url?.replace(/^https?:\/\//, "").split("/")[0]}`
    case "search":
      return `Searching for: ${action.query}`
    case "create_file":
      return `Creating file: ${action.filename}`
    default:
      return ""
  }
}

export default function JarvisPage() {
  const [, navigate] = useLocation()
  const [listening, setListening] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [status, setStatus] = useState("Say a command or type below")
  const [log, setLog] = useState<LogEntry[]>([])
  const [inputText, setInputText] = useState("")
  const [pulse, setPulse] = useState(0)
  const [ring1, setRing1] = useState(0)
  const [ring2, setRing2] = useState(0)
  const recRef = useRef<any>(null)
  const logEndRef = useRef<HTMLDivElement>(null)
  const logIdRef = useRef(0)
  const speakRef = useRef<SpeechSynthesisUtterance | null>(null)

  useEffect(() => {
    const id1 = setInterval(() => setRing1((p) => (p + 1) % 360), 30)
    const id2 = setInterval(() => setRing2((p) => (p - 0.7 + 360) % 360), 30)
    return () => { clearInterval(id1); clearInterval(id2) }
  }, [])

  useEffect(() => {
    if (listening) {
      const id = setInterval(() => setPulse((p) => (p + 1) % 100), 50)
      return () => clearInterval(id)
    }
    setPulse(0)
    return undefined
  }, [listening])

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [log])

  function addLog(type: LogEntry["type"], text: string) {
    const id = ++logIdRef.current
    const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    setLog((prev) => [...prev, { id, type, text, ts }])
  }

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return
    window.speechSynthesis.cancel()
    const utt = new SpeechSynthesisUtterance(text)
    utt.rate = 0.95
    utt.pitch = 0.85
    utt.volume = 1
    const voices = window.speechSynthesis.getVoices()
    const deep = voices.find(
      (v) => v.name.toLowerCase().includes("male") || v.name.toLowerCase().includes("david") || v.name.toLowerCase().includes("alex")
    )
    if (deep) utt.voice = deep
    speakRef.current = utt
    window.speechSynthesis.speak(utt)
  }, [])

  const handleCommand = useCallback(async (command: string) => {
    if (!command.trim()) return
    addLog("user", command)
    setProcessing(true)
    setStatus("Processing...")

    try {
      const res = await fetch("/api/gemini/jarvis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      })
      const data: JarvisAction = await res.json()

      setStatus("Say a command or type below")
      addLog("jarvis", data.message)
      speak(data.message)

      const label = actionLabel(data)
      if (label) addLog("action", label)
      executeAction(data)
    } catch {
      setStatus("Say a command or type below")
      addLog("jarvis", "I encountered an error. Please try again.")
    } finally {
      setProcessing(false)
    }
  }, [speak])

  function startListening() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SR) { setStatus("Voice not supported in this browser"); return }
    if (processing) return

    try {
      const rec = new SR()
      recRef.current = rec
      rec.lang = "en-US"
      rec.interimResults = false
      rec.maxAlternatives = 1

      rec.onstart = () => { setListening(true); setStatus("Listening...") }
      rec.onresult = (e: any) => {
        const transcript = e.results[0][0].transcript
        setListening(false)
        handleCommand(transcript)
      }
      rec.onerror = () => { setListening(false); setStatus("Say a command or type below") }
      rec.onend = () => { setListening(false) }
      rec.start()
    } catch {
      setListening(false)
    }
  }

  function stopListening() {
    if (recRef.current) { try { recRef.current.stop() } catch {} recRef.current = null }
    setListening(false)
    setStatus("Say a command or type below")
  }

  function toggleMic() {
    if (listening) stopListening()
    else startListening()
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && inputText.trim()) {
      const cmd = inputText.trim()
      setInputText("")
      handleCommand(cmd)
    }
  }

  const outerGlow = listening
    ? "0 0 60px #06b6d4, 0 0 120px #06b6d455"
    : processing
    ? "0 0 40px #a855f7, 0 0 80px #a855f755"
    : "0 0 30px #1e40af88"

  return (
    <div
      className="relative flex flex-col items-center justify-start min-h-screen overflow-hidden select-none"
      style={{ background: "radial-gradient(ellipse at 50% 30%, #050a1a 0%, #020408 100%)" }}
    >
      {/* Grid overlay */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage:
            "linear-gradient(rgba(6,182,212,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(6,182,212,0.04) 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      />

      {/* Back button */}
      <button
        onClick={() => { window.speechSynthesis?.cancel(); navigate("/") }}
        className="absolute top-4 left-4 z-10 flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all"
        style={{ background: "rgba(255,255,255,0.05)", color: "#94a3b8", border: "1px solid rgba(255,255,255,0.08)" }}
      >
        <ArrowLeft size={15} /> Back to Chat
      </button>

      {/* Premium badge */}
      <div
        className="absolute top-4 right-4 z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold"
        style={{ background: "linear-gradient(135deg,#d97706,#92400e)", color: "#fef3c7" }}
      >
        <Zap size={11} /> PREMIUM
      </div>

      {/* Header */}
      <div className="mt-16 mb-2 text-center">
        <h1
          className="text-3xl font-black tracking-widest"
          style={{ color: "#e0f2fe", textShadow: "0 0 20px #06b6d488", letterSpacing: "0.35em" }}
        >
          J.A.R.V.I.S
        </h1>
        <p className="text-xs mt-1" style={{ color: "#475569", letterSpacing: "0.2em" }}>
          QUANTUMANIA COMMAND INTERFACE
        </p>
      </div>

      {/* Central orb */}
      <div className="relative flex items-center justify-center mt-6 mb-4" style={{ width: 220, height: 220 }}>
        {/* Rotating outer ring 1 */}
        <svg className="absolute inset-0" width={220} height={220} style={{ transform: `rotate(${ring1}deg)` }}>
          <circle cx={110} cy={110} r={100} fill="none" stroke="#06b6d4" strokeWidth="1" strokeDasharray="8 12" opacity={0.5} />
        </svg>
        {/* Rotating outer ring 2 */}
        <svg className="absolute inset-0" width={220} height={220} style={{ transform: `rotate(${ring2}deg)` }}>
          <circle cx={110} cy={110} r={86} fill="none" stroke="#7c3aed" strokeWidth="1" strokeDasharray="4 18" opacity={0.4} />
        </svg>
        {/* Static mid ring */}
        <div
          className="absolute rounded-full"
          style={{
            width: 160, height: 160,
            border: "1px solid rgba(6,182,212,0.15)",
            boxShadow: "inset 0 0 20px rgba(6,182,212,0.05)",
          }}
        />
        {/* Core button */}
        <button
          onClick={toggleMic}
          disabled={processing}
          className="relative z-10 flex items-center justify-center rounded-full transition-all duration-300"
          style={{
            width: 120,
            height: 120,
            background: listening
              ? "radial-gradient(circle, #0e7490 0%, #0c4a6e 100%)"
              : processing
              ? "radial-gradient(circle, #6d28d9 0%, #3b0764 100%)"
              : "radial-gradient(circle, #1e3a5f 0%, #0f172a 100%)",
            boxShadow: outerGlow,
            border: "1px solid rgba(6,182,212,0.3)",
            transform: listening ? `scale(${1 + Math.sin(pulse * 0.12) * 0.06})` : "scale(1)",
          }}
        >
          {listening ? (
            <MicOff size={32} color="#e0f2fe" />
          ) : processing ? (
            <div
              className="rounded-full"
              style={{
                width: 32, height: 32,
                border: "3px solid #a855f7",
                borderTopColor: "transparent",
                animation: "spin 0.8s linear infinite",
              }}
            />
          ) : (
            <Mic size={32} color="#7dd3fc" />
          )}
        </button>

        {/* Pulse rings when listening */}
        {listening && (
          <>
            <div
              className="absolute rounded-full pointer-events-none"
              style={{
                width: 130, height: 130,
                border: "1px solid #06b6d4",
                opacity: 0.5 - (pulse % 50) / 100,
                transform: `scale(${1 + (pulse % 50) / 40})`,
                transition: "all 0.05s linear",
              }}
            />
            <div
              className="absolute rounded-full pointer-events-none"
              style={{
                width: 130, height: 130,
                border: "1px solid #06b6d4",
                opacity: 0.4 - ((pulse + 25) % 50) / 100,
                transform: `scale(${1 + ((pulse + 25) % 50) / 40})`,
                transition: "all 0.05s linear",
              }}
            />
          </>
        )}
      </div>

      {/* Status */}
      <p
        className="text-sm text-center px-4 mb-4 transition-all"
        style={{
          color: listening ? "#22d3ee" : processing ? "#a78bfa" : "#64748b",
          textShadow: listening ? "0 0 10px #06b6d488" : "none",
          letterSpacing: "0.05em",
        }}
      >
        {status}
      </p>

      {/* Command log */}
      <div
        className="flex-1 w-full max-w-lg mx-auto px-4 overflow-y-auto mb-4"
        style={{ maxHeight: 220 }}
      >
        {log.length === 0 ? (
          <div className="text-center mt-8" style={{ color: "#1e3a5f" }}>
            <p className="text-xs" style={{ letterSpacing: "0.1em" }}>NO COMMANDS YET</p>
            <p className="text-xs mt-1" style={{ color: "#0f2744" }}>Try: "Open YouTube" or "Create a file called notes.txt"</p>
          </div>
        ) : (
          log.map((entry) => (
            <div key={entry.id} className="mb-2 flex items-start gap-2">
              {entry.type === "user" && (
                <>
                  <span className="text-xs mt-0.5 font-bold shrink-0" style={{ color: "#475569" }}>YOU</span>
                  <p className="text-sm" style={{ color: "#e2e8f0" }}>{entry.text}</p>
                </>
              )}
              {entry.type === "jarvis" && (
                <>
                  <span className="text-xs mt-0.5 font-bold shrink-0" style={{ color: "#06b6d4", textShadow: "0 0 8px #06b6d4" }}>JARVIS</span>
                  <p className="text-sm" style={{ color: "#bae6fd" }}>{entry.text}</p>
                </>
              )}
              {entry.type === "action" && (
                <>
                  <ChevronRight size={13} className="mt-0.5 shrink-0" style={{ color: "#4ade80" }} />
                  <p className="text-xs" style={{ color: "#4ade80" }}>{entry.text}</p>
                </>
              )}
            </div>
          ))
        )}
        <div ref={logEndRef} />
      </div>

      {/* Text input */}
      <div className="w-full max-w-lg px-4 pb-8">
        <div
          className="flex items-center gap-2 rounded-xl px-4 py-3"
          style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(6,182,212,0.15)" }}
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a command and press Enter..."
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: "#e2e8f0", "::placeholder": { color: "#334155" } } as any}
          />
          {inputText.trim() && (
            <button
              onClick={() => { const c = inputText.trim(); setInputText(""); handleCommand(c) }}
              className="text-xs px-3 py-1 rounded-lg"
              style={{ background: "rgba(6,182,212,0.15)", color: "#22d3ee" }}
            >
              Run
            </button>
          )}
        </div>
        <p className="text-center text-xs mt-3" style={{ color: "#1e293b" }}>
          Can open websites, search the web, and create files
        </p>
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}
