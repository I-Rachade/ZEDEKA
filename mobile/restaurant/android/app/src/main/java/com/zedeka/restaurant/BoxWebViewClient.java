package com.zedeka.restaurant;

import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.SslErrorHandler;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;

/**
 * Serveur local du restaurant en https (backend/src/box/tls.ts) : il a son propre certificat, que le téléphone ne
 * connaît pas. On l'accepte seulement pour une adresse du réseau local (192.168.x.x, 10.x.x.x, 172.16-31.x.x, .local)
 * et seulement si son empreinte SHA-256 est celle que donne le serveur lui-même (/api/box/info, port https − 363).
 * Sans https, le micro reste refusé : ni appels ni talkie de l'équipe sur le serveur local.
 */
public class BoxWebViewClient extends BridgeWebViewClient {
    static final int HTTPS_OFFSET = 363;
    /** Empreintes déjà vérifiées pendant cette ouverture de l'appli (hôte:port → empreinte). */
    private static final Map<String, String> trusted = new HashMap<>();
    private final Handler ui = new Handler(Looper.getMainLooper());

    public BoxWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        Uri url = Uri.parse(error.getUrl());
        String host = url.getHost();
        int port = url.getPort();
        String sha = fingerprint(error.getCertificate());
        if (host == null || port <= HTTPS_OFFSET || sha == null || !isLocal(host)) {
            handler.cancel();
            return;
        }
        String key = host + ":" + port;
        synchronized (trusted) {
            if (sha.equals(trusted.get(key))) {
                handler.proceed();
                return;
            }
        }
        new Thread(() -> {
            boolean ok = sha.equals(announced(host, port - HTTPS_OFFSET));
            if (ok) synchronized (trusted) { trusted.put(key, sha); }
            ui.post(() -> {
                if (ok) handler.proceed();
                else handler.cancel();
            });
        }).start();
    }

    static boolean isLocal(String host) {
        if (host.endsWith(".local") || host.equals("localhost")) return true;
        String[] p = host.split("\\.");
        if (p.length != 4) return false;
        try {
            int a = Integer.parseInt(p[0]);
            int b = Integer.parseInt(p[1]);
            return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
        } catch (NumberFormatException e) {
            return false;
        }
    }

    /** Empreinte SHA-256 (hexadécimal minuscule) du certificat présenté. */
    static String fingerprint(SslCertificate cert) {
        if (cert == null) return null;
        try {
            Bundle state = SslCertificate.saveState(cert);
            byte[] der = state.getByteArray("x509-certificate");
            if (der == null) return null;
            byte[] d = MessageDigest.getInstance("SHA-256").digest(der);
            StringBuilder s = new StringBuilder();
            for (byte x : d) s.append(String.format("%02x", x));
            return s.toString();
        } catch (Exception e) {
            return null;
        }
    }

    /** Empreinte annoncée par le serveur local sur son adresse http. */
    static String announced(String host, int httpPort) {
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL("http://" + host + ":" + httpPort + "/api/box/info").openConnection();
            h.setConnectTimeout(3000);
            h.setReadTimeout(3000);
            if (h.getResponseCode() != 200) return null;
            try (InputStream in = h.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                JSONObject info = new JSONObject(out.toString("UTF-8"));
                return info.optBoolean("box") ? info.optString("certSha256", null) : null;
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (h != null) h.disconnect();
        }
    }
}
