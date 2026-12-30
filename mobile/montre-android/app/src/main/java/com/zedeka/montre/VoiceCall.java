package com.zedeka.montre;

import android.content.Context;
import android.media.AudioManager;

import org.json.JSONArray;
import org.json.JSONObject;
import org.webrtc.AudioSource;
import org.webrtc.AudioTrack;
import org.webrtc.DataChannel;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.audio.JavaAudioDeviceModule;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Vraie conversation à la voix depuis la montre : le serveur décroche l'appel d'un collègue (ex. le gérant).
 * Même échange que l'appli web (frontend/src/lib/voiceCall.ts) : l'appelant a déposé son offre WebRTC, la montre
 * répond avec la sienne une fois toutes ses adresses réseau trouvées, puis la voix passe de pair à pair (ou par le
 * relais TURN quand le serveur en donne un). Routes /api/montre/voice/calls/with/:peer (backend/src/watches.ts).
 */
final class VoiceCall {
    /** Appel en cours (un seul à la fois). */
    static volatile VoiceCall current = null;
    /** "connecting", "ringing" (appel sortant qui sonne), "active" ou "ended" ; l'écran se redessine à chaque changement. */
    volatile String phase = "connecting";
    volatile long startedAt = 0;
    volatile String error = null;

    volatile String callId;
    /** Appel lancé depuis la montre (page « Appeler »). */
    final boolean outgoing;
    volatile boolean muted = false;
    private AudioTrack mic;
    final String peer;
    final String name;
    private final Context ctx;
    private PeerConnectionFactory factory;
    private JavaAudioDeviceModule adm;
    private PeerConnection pc;
    private AudioSource source;
    private volatile boolean closed = false;
    private static boolean initialized = false;

    private VoiceCall(Context c, String callId, String peer, String name) {
        this.ctx = c.getApplicationContext();
        this.callId = callId;
        this.outgoing = callId == null;
        this.peer = peer;
        this.name = name;
    }

    /** Décroche : à lancer hors du fil de l'interface. */
    static void answer(Context c, String callId, String peer, String name) {
        if (current != null && !"ended".equals(current.phase)) return;
        VoiceCall v = new VoiceCall(c, callId, peer, name);
        current = v;
        v.changed();
        new Thread(() -> {
            try {
                v.run();
            } catch (Exception e) {
                v.fail("La voix ne passe pas : " + e.getMessage());
            }
        }, "zedeka-voix").start();
    }

    /** Appelle un collègue (page « Appeler ») : à lancer depuis l'interface. */
    static void call(Context c, String peer, String name) {
        if (current != null && !"ended".equals(current.phase)) return;
        VoiceCall v = new VoiceCall(c, null, peer, name);
        current = v;
        v.changed();
        new Thread(() -> {
            try {
                v.runOutgoing();
            } catch (Exception e) {
                v.fail("L'appel n'est pas passé : " + e.getMessage());
            }
        }, "zedeka-voix").start();
    }

    /** Coupe ou rend le micro (bouton « Muet »). */
    void toggleMute() {
        muted = !muted;
        AudioTrack t = mic;
        if (t != null) t.setEnabled(!muted);
        changed();
    }

    /** Raccroche (bouton « Raccrocher »). */
    void hangUp() {
        new Thread(() -> {
            try {
                if (callId != null) Api.post(ctx, path("/" + callId + "/end"), new JSONObject().put("reason", "HANGUP"));
            } catch (Exception ignored) {
                // L'autre verra l'appel se couper quand même.
            }
            close();
        }, "zedeka-raccroche").start();
    }

    private String path(String rest) throws Exception {
        return "/voice/calls/with/" + URLEncoder.encode(peer, "UTF-8") + rest;
    }

    private void run() throws Exception {
        // 1. L'offre de l'appelant (seulement tant que ça sonne).
        JSONObject state = Api.get(ctx, path(""));
        JSONObject call = state.optJSONObject("call");
        if (call == null || !callId.equals(call.optString("id")) || !"RINGING".equals(call.optString("status"))) {
            fail("L'appel est déjà terminé.");
            return;
        }
        String offer = call.optString("offer", "");
        if (offer.isEmpty()) {
            fail("L'appel est déjà terminé.");
            return;
        }

        CountDownLatch gathered = connect();

        // 4. Offre de l'appelant, réponse de la montre, puis attente de toutes les adresses réseau.
        Sdp set = new Sdp();
        pc.setRemoteDescription(set, new SessionDescription(SessionDescription.Type.OFFER, offer));
        set.await();
        Sdp made = new Sdp();
        pc.createAnswer(made, new MediaConstraints());
        SessionDescription answer = made.await();
        Sdp local = new Sdp();
        pc.setLocalDescription(local, answer);
        local.await();
        gathered.await(6, TimeUnit.SECONDS);
        if (closed) return;
        SessionDescription done = pc.getLocalDescription();
        Api.post(ctx, path("/" + callId + "/answer"), new JSONObject().put("answer", done != null ? done.description : answer.description));

        // 5. Tant que l'appel dure : on regarde toutes les 2 s si l'autre a raccroché.
        while (!closed) {
            Thread.sleep(2000);
            try {
                JSONObject s = Api.get(ctx, path("")).optJSONObject("call");
                if (s == null || !callId.equals(s.optString("id")) || "ENDED".equals(s.optString("status"))) {
                    close();
                }
            } catch (Api.Failure f) {
                if (f.status == 403 || f.status == 404) close();
            } catch (Exception ignored) {
                // Réseau coupé un instant : on réessaie.
            }
        }
    }

    /** Prépare la connexion (serveurs réseau, micro, haut-parleur). Rend le signal « adresses trouvées ». */
    private CountDownLatch connect() throws Exception {
        // 2. Serveurs réseau (STUN, et relais TURN si configuré).
        JSONObject ice = Api.get(ctx, path("/ice"));
        List<PeerConnection.IceServer> servers = new ArrayList<>();
        JSONArray list = ice.optJSONArray("iceServers");
        if (list != null) {
            for (int i = 0; i < list.length(); i++) {
                JSONObject s = list.getJSONObject(i);
                List<String> urls = new ArrayList<>();
                JSONArray u = s.optJSONArray("urls");
                if (u != null) for (int j = 0; j < u.length(); j++) urls.add(u.getString(j));
                else if (!s.optString("urls").isEmpty()) urls.add(s.optString("urls"));
                if (urls.isEmpty()) continue;
                PeerConnection.IceServer.Builder b = PeerConnection.IceServer.builder(urls);
                if (s.has("username")) b.setUsername(s.optString("username"));
                if (s.has("credential")) b.setPassword(s.optString("credential"));
                servers.add(b.createIceServer());
            }
        }
        if (servers.isEmpty()) servers.add(PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer());

        // 3. Connexion avec le micro de la montre.
        synchronized (VoiceCall.class) {
            if (!initialized) {
                PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(ctx).createInitializationOptions());
                initialized = true;
            }
        }
        adm = JavaAudioDeviceModule.builder(ctx)
                .setUseHardwareAcousticEchoCanceler(true)
                .setUseHardwareNoiseSuppressor(true)
                .createAudioDeviceModule();
        factory = PeerConnectionFactory.builder().setAudioDeviceModule(adm).createPeerConnectionFactory();
        PeerConnection.RTCConfiguration cfg = new PeerConnection.RTCConfiguration(servers);
        cfg.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        if (ice.optBoolean("relayOnly", false)) cfg.iceTransportsType = PeerConnection.IceTransportsType.RELAY;
        CountDownLatch gathered = new CountDownLatch(1);
        pc = factory.createPeerConnection(cfg, new Observer() {
            @Override
            public void onIceGatheringChange(PeerConnection.IceGatheringState s) {
                if (s == PeerConnection.IceGatheringState.COMPLETE) gathered.countDown();
            }

            @Override
            public void onConnectionChange(PeerConnection.PeerConnectionState s) {
                if (s == PeerConnection.PeerConnectionState.CONNECTED && !"active".equals(phase)) {
                    phase = "active";
                    startedAt = System.currentTimeMillis();
                    changed();
                } else if (s == PeerConnection.PeerConnectionState.FAILED) {
                    try {
                        if (callId != null) Api.post(ctx, path("/" + callId + "/end"), new JSONObject().put("reason", "FAILED"));
                    } catch (Exception ignored) {
                        // rien
                    }
                    fail("La voix ne passe pas sur ce réseau.");
                }
            }
        });
        if (pc == null) throw new IllegalStateException("WebRTC indisponible");
        source = factory.createAudioSource(new MediaConstraints());
        AudioTrack track = factory.createAudioTrack("micro", source);
        mic = track;
        pc.addTrack(track, Collections.singletonList("montre"));

        AudioManager am = ctx.getSystemService(AudioManager.class);
        if (am != null) {
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
            am.setSpeakerphoneOn(true);
        }

        return gathered;
    }

    /** Appel sortant : offre de la montre, puis attente de la réponse du collègue. */
    private void runOutgoing() throws Exception {
        CountDownLatch gathered = connect();
        Sdp made = new Sdp();
        pc.createOffer(made, new MediaConstraints());
        SessionDescription offer = made.await();
        Sdp local = new Sdp();
        pc.setLocalDescription(local, offer);
        local.await();
        gathered.await(6, TimeUnit.SECONDS);
        if (closed) return;
        SessionDescription done = pc.getLocalDescription();
        JSONObject started = Api.post(ctx, path(""), new JSONObject().put("offer", done != null ? done.description : offer.description));
        JSONObject first = started.has("call") ? started.optJSONObject("call") : started;
        callId = first != null ? first.optString("id", null) : null;
        if (callId == null) {
            fail("L'appel n'est pas passé.");
            return;
        }
        phase = "ringing";
        changed();
        boolean answered = false;
        while (!closed) {
            Thread.sleep(answered ? 2000 : 1000);
            JSONObject s;
            try {
                s = Api.get(ctx, path("")).optJSONObject("call");
            } catch (Api.Failure f) {
                if (f.status == 403 || f.status == 404) close();
                continue;
            } catch (Exception e) {
                continue;
            }
            if (s == null || !callId.equals(s.optString("id")) || "ENDED".equals(s.optString("status"))) {
                if (!answered && s != null && "DECLINED".equals(s.optString("endReason"))) error = name + " ne peut pas répondre.";
                else if (!answered) error = name + " n'a pas répondu.";
                close();
                return;
            }
            String answer = s.optString("answer", "");
            if (!answered && "ACTIVE".equals(s.optString("status")) && !answer.isEmpty() && !"null".equals(answer)) {
                answered = true;
                Sdp set = new Sdp();
                pc.setRemoteDescription(set, new SessionDescription(SessionDescription.Type.ANSWER, answer));
                set.await();
                phase = "connecting";
                changed();
            }
        }
    }

    private void fail(String message) {
        error = message;
        close();
    }

    synchronized void close() {
        if (closed) return;
        closed = true;
        phase = "ended";
        try {
            if (pc != null) pc.dispose();
            if (source != null) source.dispose();
            if (factory != null) factory.dispose();
            if (adm != null) adm.release();
        } catch (Exception ignored) {
            // déjà libéré
        }
        AudioManager am = ctx.getSystemService(AudioManager.class);
        if (am != null) {
            am.setSpeakerphoneOn(false);
            am.setMode(AudioManager.MODE_NORMAL);
        }
        changed();
    }

    private void changed() {
        Runnable r = WatchService.onChange;
        if (r != null) new android.os.Handler(android.os.Looper.getMainLooper()).post(r);
    }

    /** Attend la fin d'une étape SDP (création ou pose d'une description). */
    private static final class Sdp implements SdpObserver {
        private final CountDownLatch latch = new CountDownLatch(1);
        private SessionDescription desc;
        private String error;

        @Override
        public void onCreateSuccess(SessionDescription d) {
            desc = d;
            latch.countDown();
        }

        @Override
        public void onSetSuccess() {
            latch.countDown();
        }

        @Override
        public void onCreateFailure(String e) {
            error = e;
            latch.countDown();
        }

        @Override
        public void onSetFailure(String e) {
            error = e;
            latch.countDown();
        }

        SessionDescription await() throws Exception {
            if (!latch.await(8, TimeUnit.SECONDS)) throw new IllegalStateException("délai dépassé");
            if (error != null) throw new IllegalStateException(error);
            return desc;
        }
    }

    /** Observateur vide : on ne garde que ce qui sert. */
    private static class Observer implements PeerConnection.Observer {
        @Override public void onSignalingChange(PeerConnection.SignalingState s) {}
        @Override public void onIceConnectionChange(PeerConnection.IceConnectionState s) {}
        @Override public void onIceConnectionReceivingChange(boolean b) {}
        @Override public void onIceGatheringChange(PeerConnection.IceGatheringState s) {}
        @Override public void onIceCandidate(IceCandidate c) {}
        @Override public void onIceCandidatesRemoved(IceCandidate[] c) {}
        @Override public void onAddStream(MediaStream s) {}
        @Override public void onRemoveStream(MediaStream s) {}
        @Override public void onDataChannel(DataChannel d) {}
        @Override public void onRenegotiationNeeded() {}
    }
}
