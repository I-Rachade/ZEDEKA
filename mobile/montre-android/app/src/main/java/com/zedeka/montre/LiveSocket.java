package com.zedeka.montre;

import android.content.Context;
import android.os.Handler;

import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Temps réel de la montre (audit du 31 déc. 2026) : une connexion /api/live ouverte pendant le service. Le serveur
 * envoie « changed » (sans aucune donnée) quand un appel de table, un message du talkie ou un appel direct arrive ;
 * la montre relit alors tout de suite. Connectée, elle ne relit d'elle-même que toutes les 30 s (secours). Coupée,
 * elle revient à la lecture toutes les 5 s et se reconnecte (10 s, puis jusqu'à 2 min).
 * Ancien serveur sans /realtime, ou ticket absent : rien ne change, la lecture toutes les 5 s continue.
 */
final class LiveSocket {
    interface Listener {
        /** Un changement est signalé, ou la connexion vient de s'ouvrir (un signal a pu passer pendant la coupure). */
        void changed();
    }

    private static final long PING_MS = 30_000;
    private static final long FIRST_RETRY_MS = 10_000;
    private static final long MAX_RETRY_MS = 120_000;

    private final Context app;
    private final Handler handler;
    private final Listener listener;
    private final OkHttpClient client = new OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build();
    private WebSocket socket;
    private volatile boolean open = false;
    private boolean stopped = false;
    private long retryMs = FIRST_RETRY_MS;

    private final Runnable connectTask = this::connect;
    private final Runnable pingTask = new Runnable() {
        @Override
        public void run() {
            WebSocket s = socket;
            if (s != null && open) s.send("ping");
            handler.postDelayed(this, PING_MS);
        }
    };

    LiveSocket(Context c, Handler handler, Listener listener) {
        this.app = c.getApplicationContext();
        this.handler = handler;
        this.listener = listener;
    }

    boolean isOpen() {
        return open;
    }

    /** À appeler sur le fil du handler. */
    void start() {
        stopped = false;
        handler.post(connectTask);
        handler.postDelayed(pingTask, PING_MS);
    }

    void stop() {
        stopped = true;
        handler.removeCallbacks(connectTask);
        handler.removeCallbacks(pingTask);
        WebSocket s = socket;
        socket = null;
        open = false;
        if (s != null) s.close(1000, null);
        client.dispatcher().executorService().shutdown();
    }

    private void connect() {
        if (stopped || socket != null) return;
        String ticket;
        try {
            JSONObject r = Api.get(app, "/realtime");
            ticket = r.isNull("ticket") ? null : r.optString("ticket", null);
        } catch (Exception e) {
            ticket = null;
        }
        if (ticket == null || ticket.isEmpty()) {
            retryLater();
            return;
        }
        String base = new Prefs(app).server().replaceAll("/+$", "").replaceFirst("^http", "ws");
        String url;
        try {
            url = base + "/api/live?t=" + URLEncoder.encode(ticket, "UTF-8");
        } catch (Exception e) {
            retryLater();
            return;
        }
        socket = client.newWebSocket(new Request.Builder().url(url).build(), new WebSocketListener() {
            @Override
            public void onOpen(WebSocket ws, Response response) {
                handler.post(() -> {
                    if (ws != socket) return;
                    open = true;
                    retryMs = FIRST_RETRY_MS;
                    listener.changed();
                });
            }

            @Override
            public void onMessage(WebSocket ws, String text) {
                if (text.startsWith("{")) handler.post(() -> {
                    if (ws == socket) listener.changed();
                });
            }

            @Override
            public void onClosed(WebSocket ws, int code, String reason) {
                handler.post(() -> lost(ws));
            }

            @Override
            public void onFailure(WebSocket ws, Throwable t, Response response) {
                handler.post(() -> lost(ws));
            }
        });
    }

    private void lost(WebSocket ws) {
        if (ws != socket) return;
        socket = null;
        open = false;
        retryLater();
    }

    private void retryLater() {
        if (stopped) return;
        handler.removeCallbacks(connectTask);
        handler.postDelayed(connectTask, retryMs);
        retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }
}
