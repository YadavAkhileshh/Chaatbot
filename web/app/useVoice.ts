"use client";

import { useEffect, useRef, useState } from "react";
import { API_BASE, getToken } from "@/lib/api";

const MAX_RECORD_SECONDS = 15;

function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
}

/**
 * Reliable voice input:
 * Primary: MediaRecorder (noise suppression + echo cancellation) ->
 *          POST /api/voice/transcribe (Groq Whisper v3 Turbo -> Gemini fallback).
 * Works cleanly across Chrome, Edge, Brave, Firefox, Safari, and mobile,
 * and handles Indian English + Hinglish far better than browser SpeechRecognition.
 */
export function useVoice(
  onText: (text: string) => void,
  ensureToken?: () => Promise<string>,
) {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number>(0);

  function clearTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setSeconds(0);
  }

  function stopStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  useEffect(() => {
    return () => {
      clearTimer();
      stopStream();
    };
  }, []);

  async function startRecording() {
    setError(null);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Microphone recording isn't supported in this browser. Try Chrome, Edge, or Safari.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const chosenMime = pickMimeType();
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        const elapsedMs = Date.now() - startTimeRef.current;
        clearTimer();
        stopStream();
        setListening(false);
        recorderRef.current = null;

        const mime = (recorder.mimeType || chosenMime || "audio/webm").split(";")[0];
        const blob = new Blob(chunks, { type: mime });
        if (elapsedMs < 600 || blob.size < 1500) {
          setError("Recording was too short. Tap the mic, speak clearly, then tap Stop.");
          return;
        }

        setTranscribing(true);
        try {
          let token = getToken();
          if (!token && ensureToken) token = await ensureToken();
          const form = new FormData();
          const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
          form.append("audio", blob, `voice.${ext}`);

          const res = await fetch(`${API_BASE}/api/voice/transcribe`, {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: form,
          });
          if (!res.ok) {
            const errData = (await res.json().catch(() => ({}))) as { detail?: string };
            throw new Error(errData.detail || `Transcription failed (${res.status})`);
          }
          const data = (await res.json()) as { text?: string };
          const text = (data.text || "").trim();
          if (text) {
            onText(text);
          } else {
            setError("Didn't catch clear speech. Try speaking closer to the mic.");
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not transcribe audio.");
        } finally {
          setTranscribing(false);
        }
      };

      startTimeRef.current = Date.now();
      setListening(true);
      setSeconds(0);
      timerRef.current = setInterval(() => {
        const s = Math.floor((Date.now() - startTimeRef.current) / 1000);
        setSeconds(s);
        if (s >= MAX_RECORD_SECONDS && recorder.state === "recording") {
          recorder.stop();
        }
      }, 250);

      recorder.start(250);
    } catch {
      clearTimer();
      stopStream();
      setListening(false);
      setError("Microphone permission denied. Allow mic access in your browser settings.");
    }
  }

  function stopListening() {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    } else {
      clearTimer();
      stopStream();
      setListening(false);
    }
  }

  function listen() {
    if (listening) {
      stopListening();
    } else if (!transcribing) {
      void startRecording();
    }
  }

  function speak(text: string) {
    if (muted || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const clean = text
      .replaceAll("₹", "rupees ")
      .replaceAll("✓", "")
      .replaceAll("✗", "")
      .replaceAll("*", "");
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = "en-IN";
    window.speechSynthesis.speak(u);
  }

  return {
    listening,
    transcribing,
    seconds,
    error,
    clearError: () => setError(null),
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
