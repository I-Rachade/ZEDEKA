package com.zedeka.montre;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaPlayer;
import android.media.MediaRecorder;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Talkie de l'équipe (API /api/montre/talkie, src/teamVoice.ts) : on garde le doigt sur « Parler », la montre enregistre
 * un WAV mono 16 bits à 16 kHz (15 s au plus), puis l'envoie au collègue choisi, à la caisse ou à toute la salle.
 * Les messages reçus vibrent ; on les écoute sur le haut-parleur de la montre quand elle en a un, sinon on lit le texte
 * des messages rapides.
 */
final class Talkie {
    static final int RATE = 16_000;
    static final long MAX_MS = 15_000;

    static final class Contact {
        String key;
        String name;
    }

    static final class Note {
        String id;
        String fromName;
        String toName;
        boolean mine;
        String text;
        boolean audio;
        long durationMs;
        long at;
    }

    /** Destinataires et messages rapides, relus avec « /me ». */
    static volatile List<Contact> contacts = new ArrayList<>();
    static volatile List<String> quick = new ArrayList<>();
    /** Derniers messages (les plus récents d'abord). */
    static volatile List<Note> notes = new ArrayList<>();
    static volatile String to = null;

    private Talkie() {}

    static boolean hasSpeaker(Context c) {
        return c.getPackageManager().hasSystemFeature(PackageManager.FEATURE_AUDIO_OUTPUT);
    }

    static void loadContacts(Context c) throws Exception {
        JSONObject r = Api.get(c, "/talkie/contacts");
        List<Contact> list = new ArrayList<>();
        JSONArray a = r.optJSONArray("contacts");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject o = a.getJSONObject(i);
            Contact ct = new Contact();
            ct.key = o.getString("key");
            ct.name = o.optString("name");
            list.add(ct);
        }
        List<String> q = new ArrayList<>();
        JSONArray qa = r.optJSONArray("quick");
        for (int i = 0; qa != null && i < qa.length(); i++) q.add(qa.getString(i));
        contacts = list;
        quick = q;
        // Par défaut : la caisse, sinon le premier.
        if (to == null || keyIndex(to) < 0) to = keyIndex("desk") >= 0 ? "desk" : (list.isEmpty() ? null : list.get(0).key);
    }

    static int keyIndex(String key) {
        List<Contact> list = contacts;
        for (int i = 0; i < list.size(); i++) if (list.get(i).key.equals(key)) return i;
        return -1;
    }

    static String toName() {
        int i = to == null ? -1 : keyIndex(to);
        return i < 0 ? "—" : contacts.get(i).name;
    }

    /** Destinataire suivant (bouton « Pour : … »). */
    static void nextTarget() {
        List<Contact> list = contacts;
        if (list.isEmpty()) return;
        int i = to == null ? -1 : keyIndex(to);
        to = list.get((i + 1) % list.size()).key;
    }

    /** Lit les messages ; renvoie ceux reçus depuis la lecture précédente (pas les siens). */
    static List<Note> poll(Context c) throws Exception {
        JSONObject r = Api.get(c, "/talkie");
        JSONArray a = r.optJSONArray("notes");
        List<Note> list = new ArrayList<>();
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject o = a.getJSONObject(i);
            Note n = new Note();
            n.id = o.getString("id");
            n.fromName = o.getJSONObject("from").optString("name");
            n.toName = o.getJSONObject("to").optString("name");
            n.mine = o.optBoolean("mine");
            n.text = o.isNull("text") ? null : o.optString("text");
            n.audio = o.optBoolean("hasAudio");
            n.durationMs = o.optLong("durationMs");
            try {
                n.at = Instant.parse(o.getString("at")).toEpochMilli();
            } catch (Exception e) {
                n.at = System.currentTimeMillis();
            }
            list.add(n);
        }
        List<Note> before = notes;
        List<Note> fresh = new ArrayList<>();
        boolean first = before.isEmpty();
        for (Note n : list) {
            if (n.mine) continue;
            boolean known = false;
            for (Note b : before) if (b.id.equals(n.id)) known = true;
            // Première lecture : seulement les messages de la dernière minute vibrent.
            if (!known && (!first || System.currentTimeMillis() - n.at < 60_000)) fresh.add(n);
        }
        notes = list;
        return fresh;
    }

    static void sendText(Context c, String text) throws Exception {
        if (to == null) throw new Exception("Choisissez à qui parler");
        Api.post(c, "/talkie", new JSONObject().put("to", to).put("text", text));
    }

    static void sendAudio(Context c, byte[] wav) throws Exception {
        if (to == null) throw new Exception("Choisissez à qui parler");
        Api.post(c, "/talkie", new JSONObject().put("to", to).put("audio", Base64.encodeToString(wav, Base64.NO_WRAP)));
    }

    /** Joue un message vocal sur le haut-parleur de la montre. */
    static void play(Context c, String id, Runnable done) throws Exception {
        byte[] wav = Api.bytes(c, "/talkie/" + id + "/audio");
        File f = new File(c.getCacheDir(), "talkie.wav");
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(wav);
        }
        MediaPlayer p = new MediaPlayer();
        p.setDataSource(f.getAbsolutePath());
        p.setOnCompletionListener(mp -> {
            mp.release();
            if (done != null) done.run();
        });
        p.prepare();
        p.start();
    }

    // --- Enregistrement ---

    static final class Recorder {
        private AudioRecord rec;
        private Thread thread;
        private final ByteArrayOutputStream pcm = new ByteArrayOutputStream();
        private volatile boolean running;
        final long startedAt = System.currentTimeMillis();

        @SuppressLint("MissingPermission") // demandée par MainActivity avant le premier enregistrement
        Recorder() {
            int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            rec = new AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
            if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
                rec.release();
                rec = null;
                throw new IllegalStateException("Micro indisponible");
            }
            running = true;
            rec.startRecording();
            thread = new Thread(() -> {
                byte[] buf = new byte[2048];
                long max = RATE * 2L * MAX_MS / 1000;
                while (running) {
                    int n = rec.read(buf, 0, buf.length);
                    if (n > 0 && pcm.size() < max) pcm.write(buf, 0, (int) Math.min(n, max - pcm.size()));
                    if (pcm.size() >= max) running = false;
                }
            });
            thread.start();
        }

        long elapsed() {
            return System.currentTimeMillis() - startedAt;
        }

        /** Arrête et renvoie le WAV (null si trop court : simple toucher). */
        byte[] stop() {
            running = false;
            try {
                thread.join(500);
            } catch (InterruptedException ignored) {
            }
            if (rec != null) {
                try {
                    rec.stop();
                } catch (Exception ignored) {
                }
                rec.release();
                rec = null;
            }
            byte[] data = pcm.toByteArray();
            if (data.length < RATE * 2 * 4 / 10) return null;
            return wav(data);
        }
    }

    static byte[] wav(byte[] pcm) {
        ByteBuffer b = ByteBuffer.allocate(44 + pcm.length).order(ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes()).putInt(36 + pcm.length).put("WAVE".getBytes());
        b.put("fmt ".getBytes()).putInt(16).putShort((short) 1).putShort((short) 1).putInt(RATE).putInt(RATE * 2).putShort((short) 2).putShort((short) 16);
        b.put("data".getBytes()).putInt(pcm.length).put(pcm);
        return b.array();
    }
}
