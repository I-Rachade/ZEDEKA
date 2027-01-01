package com.zedeka.montre;

import android.content.Context;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Appels à l'API Zedeka (/api/montre, src/watches.ts). À lancer hors du fil de l'interface. */
final class Api {
    static final class Failure extends IOException {
        final int status;
        Failure(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private Api() {}

    /**
     * Batterie de la montre en %, envoyée au serveur (page Montres du gérant). -1 si inconnue.
     * Lue sur l'annonce système ACTION_BATTERY_CHANGED (même valeur que l'icône de la montre).
     */
    static int battery(Context c) {
        android.content.Intent b = batteryIntent(c);
        if (b == null) return -1;
        int level = b.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1);
        int scale = b.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, 100);
        if (level < 0 || scale <= 0) return -1;
        int pct = Math.round(level * 100f / scale);
        return pct >= 0 && pct <= 100 ? pct : -1;
    }

    static boolean charging(Context c) {
        android.content.Intent b = batteryIntent(c);
        if (b == null) return false;
        int status = b.getIntExtra(android.os.BatteryManager.EXTRA_STATUS, -1);
        return status == android.os.BatteryManager.BATTERY_STATUS_CHARGING || status == android.os.BatteryManager.BATTERY_STATUS_FULL;
    }

    private static android.content.Intent batteryIntent(Context c) {
        try {
            return c.getApplicationContext().registerReceiver(null, new android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED));
        } catch (RuntimeException e) {
            return null;
        }
    }

    static JSONObject get(Context c, String path) throws IOException {
        return call(c, "GET", path, null);
    }

    static JSONObject post(Context c, String path, JSONObject body) throws IOException {
        return call(c, "POST", path, body);
    }

    /** Réponse en liste JSON (ex. /voice/calls/contacts). */
    static org.json.JSONArray array(Context c, String path) throws IOException {
        String text = new String(bytes(c, path), StandardCharsets.UTF_8).trim();
        try {
            return text.startsWith("[") ? new org.json.JSONArray(text) : new org.json.JSONArray();
        } catch (Exception e) {
            return new org.json.JSONArray();
        }
    }

    /** Son d'un message du talkie (WAV). */
    static byte[] bytes(Context c, String path) throws IOException {
        Prefs prefs = new Prefs(c);
        String base = prefs.server().replaceAll("/+$", "");
        HttpURLConnection h = (HttpURLConnection) new URL(base + "/api/montre" + path).openConnection();
        try {
            h.setConnectTimeout(8000);
            h.setReadTimeout(15000);
            String token = prefs.token();
            if (token != null) h.setRequestProperty("Authorization", "Bearer " + token);
            int status = h.getResponseCode();
            if (status >= 400) throw new Failure(status, "Message introuvable ou effacé");
            try (InputStream s = h.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = s.read(buf)) > 0) out.write(buf, 0, n);
                return out.toByteArray();
            }
        } finally {
            h.disconnect();
        }
    }

    private static JSONObject call(Context c, String method, String path, JSONObject body) throws IOException {
        Prefs prefs = new Prefs(c);
        String base = prefs.server().replaceAll("/+$", "");
        HttpURLConnection h = (HttpURLConnection) new URL(base + "/api/montre" + path).openConnection();
        try {
            h.setRequestMethod(method);
            h.setConnectTimeout(8000);
            h.setReadTimeout(10000);
            h.setRequestProperty("Accept", "application/json");
            String token = prefs.token();
            if (token != null) h.setRequestProperty("Authorization", "Bearer " + token);
            int level = battery(c);
            if (level >= 0) h.setRequestProperty("X-Watch-Battery", String.valueOf(level));
            // En charge : pas d'alerte « batterie faible » au gérant.
            if (level >= 0 && charging(c)) h.setRequestProperty("X-Watch-Charging", "1");
            if (body != null) {
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                try (OutputStream out = h.getOutputStream()) {
                    out.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = h.getResponseCode();
            String text = read(status >= 400 ? h.getErrorStream() : h.getInputStream());
            JSONObject json = text.isEmpty() ? new JSONObject() : parse(text);
            if (status >= 400) {
                String msg = json.optString("error", "");
                throw new Failure(status, msg.isEmpty() ? "Erreur " + status : msg);
            }
            return json;
        } finally {
            h.disconnect();
        }
    }

    private static JSONObject parse(String text) {
        try {
            return new JSONObject(text);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream s = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = s.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
