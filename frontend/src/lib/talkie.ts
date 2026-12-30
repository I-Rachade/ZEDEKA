"use client";

// Enregistrement d'un message du talkie (API src/teamVoice.ts) : le micro est lu en PCM puis rangé dans un WAV mono
// 16 bits à 16 kHz, que lisent tous les appareils de l'équipe (navigateur, Android, montres Wear OS et Apple Watch).
// 15 secondes au plus : l'enregistrement s'arrête tout seul.

export const TALKIE_MAX_MS = 15_000;
const RATE = 16_000;

// Micro utilisable ici ? Il faut une page sûre (https, ou le serveur local en https) et un navigateur récent.
export const micSupported = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== "undefined";

export type Recording = { stop: () => Promise<{ base64: string; ms: number }>; cancel: () => void };

export async function startRecording(onAutoStop?: () => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  // ScriptProcessor : simple et présent partout (une AudioWorklet demanderait un fichier à part).
  const node = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let frames = 0;
  const maxFrames = (ctx.sampleRate * TALKIE_MAX_MS) / 1000;
  let done = false;
  node.onaudioprocess = (e) => {
    if (done) return;
    const data = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(data));
    frames += data.length;
    if (frames >= maxFrames) onAutoStop?.();
  };
  source.connect(node);
  node.connect(ctx.destination);
  const close = () => {
    done = true;
    node.disconnect();
    source.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
  };
  return {
    cancel: close,
    stop: async () => {
      const rate = ctx.sampleRate;
      close();
      const all = new Float32Array(Math.min(frames, maxFrames));
      let at = 0;
      for (const c of chunks) {
        if (at >= all.length) break;
        all.set(c.subarray(0, all.length - at), at);
        at += c.length;
      }
      const pcm = resample(all, rate, RATE);
      return { base64: toBase64(wav(pcm, RATE)), ms: Math.round((pcm.length / RATE) * 1000) };
    },
  };
}

// Rééchantillonnage simple (moyenne des échantillons d'un même pas) vers 16 kHz.
function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j]!;
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

function wav(pcm: Float32Array, rate: number): Uint8Array {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i]!)) * 0x7fff, true);
  return new Uint8Array(buf);
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
