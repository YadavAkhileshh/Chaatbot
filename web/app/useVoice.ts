"use client";

import { useRef, useState } from "react";
import { API_BASE, getToken } from "@/lib/api";

/**
 * Voice hook with automatic fallback:
 * 1. Tries browser SpeechRecognition (fast, zero upload).
 * 2. If Chrome/Brave/Edge throws a "network" error or lacks SpeechRecognition,
 *    falls back to MediaRecorder -> POST /api/voice/transcribe (Gemini audio).
 */
export function useVoice(
  onText: (text: string) => void,
  ensureToken?: () => Promise<string>,
) {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [mode, setMode] = useState<"idle" | "browser" | "server">("idle");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  function stopStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function startServerRecording() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Microphone recording isn't supported in this browser. Try Chrome or Edge.");
      setListening(false);
      setMode("idle");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        stopStream();
        setListening(false);
        setMode("idle");
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          let token = getToken();
          if (!token && ensureToken) token = await ensureToken();
          const form = new FormData();
          form.append("audio", blob, "voice.webm");
          const res = await fetch(`${API_BASE}/api/voice/transcribe`, {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: form,
          });
          if (!res.ok) throw new Error(`Transcription error (${res.status})`);
          const data = (await res.json()) as { text?: string };
          if (data.text?.trim()) onText(data.text.trim());
          else setError("Didn't catch any speech. Please try again.");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Voice upload failed.");
        } finally {
          setTranscribing(false);
        }
      };

      setMode("server");
      setListening(true);
      recorder.start();
    } catch {
      stopStream();
      setListening(false);
      setMode("idle");
      setError("Microphone permission denied. Allow mic access in your browser settings.");
    }
  }

  function stopListening() {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    } else {
      stopStream();
      setListening(false);
      setMode("idle");
    }
  }

  function listen() {
    if (listening) {
      stopListening();
      return;
    }
    setError(null);
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    const Recognition = w.SpeechRecognition || w.webkitSpeechRecognition;

    if (!Recognition) {
      // Directly use server-side Gemini fallback
      void startServerRecording();
      return;
    }

    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    const r = new Recognition();
    r.lang = "en-IN";
    r.interimResults = false;
    r.maxAlternatives = 1;

    let fellBack = false;
    r.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) onText(transcript);
    };
    r.onerror = (e) => {
      if (e.error === "network" || e.error === "service-not-allowed") {
        // Common in Brave/Edge/sandboxed browsers: seamlessly fall back to MediaRecorder + Gemini!
        fellBack = true;
        setError("Browser speech service unavailable — switching to Gemini voice recording. Tap Stop when done.");
        void startServerRecording();
      } else if (e.error !== "aborted") {
        setError(`Voice input error: ${e.error}`);
      }
    };
    r.onend = () => {
      if (!fellBack) {
        setListening(false);
        setMode("idle");
      }
    };

    try {
      setMode("browser");
      setListening(true);
      r.start();
    } catch {
      void startServerRecording();
    }
  }

  function speak(text: string) {
    if (muted || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const clean = text.replaceAll("₹", "rupees ").replaceAll("✓", "").replaceAll("✗", "");
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = "en-IN";
    window.speechSynthesis.speak(u);
  }

  return {
    listening,
    transcribing,
    error,
    clearError: () => setError(null),
    mode,
    muted,
    toggleMute: () => {
      setMuted((m) => {
        if (!m && typeof window !== "undefined" && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
        }
        return !m;
      });
    },
    listen,
    stopListening,
    speak,
  };
}

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
}
