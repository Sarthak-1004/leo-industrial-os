import "server-only";

/**
 * Speech-to-text adapter (VOICE-01). The provider is chosen after the Gujarati/Hindi accuracy
 * spike (VOICE-04), so it is configured, not hard-coded: STT_URL points at a multipart
 * transcription endpoint ("file" + "model" fields, JSON `{ text }` back). Audio is transcribed
 * and discarded; only the transcript is kept (VOICE-05).
 */
export type Transcript = { text: string; latencyMs: number; provider: string };

export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export function sttConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.STT_URL && env.STT_API_KEY);
}

export async function transcribe(audio: Blob, filename: string, env: NodeJS.ProcessEnv = process.env): Promise<Transcript> {
  if (!sttConfigured(env)) throw new Error("Speech-to-text is not configured (STT_URL, STT_API_KEY)");
  if (audio.size > MAX_AUDIO_BYTES) throw new Error("Voice note is too long (about 2 minutes maximum)");
  const started = Date.now();
  const form = new FormData();
  form.set("file", audio, filename);
  if (env.STT_MODEL) form.set("model", env.STT_MODEL);
  if (env.STT_LANGUAGE) form.set("language", env.STT_LANGUAGE);
  const res = await fetch(env.STT_URL!, { method: "POST", headers: { Authorization: `Bearer ${env.STT_API_KEY}` }, body: form, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Speech-to-text failed (${res.status})`);
  const data = (await res.json()) as { text?: string; transcript?: string };
  const text = (data.text ?? data.transcript ?? "").trim();
  if (!text) throw new Error("No speech recognised");
  return { text, latencyMs: Date.now() - started, provider: new URL(env.STT_URL!).hostname };
}
