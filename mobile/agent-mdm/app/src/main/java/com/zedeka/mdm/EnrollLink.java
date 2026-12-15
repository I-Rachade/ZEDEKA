package com.zedeka.mdm;

import android.net.Uri;

import org.json.JSONObject;

/**
 * Comprend toutes les formes d'invitation :
 *  - QR code de la page d'enrôlement : {"server":"https://…","token":"…"}
 *  - lien d'invitation : https://serveur/enroll?t=…
 *  - lien « Ouvrir dans Agent MDM » : zedekamdm://enroll?server=https://…&t=…
 *  - code seul (serveur par défaut ou saisi à la main)
 */
final class EnrollLink {
    final String server;
    final String token;

    EnrollLink(String server, String token) {
        this.server = server;
        this.token = token;
    }

    /** Serveur de Zedeka (https, hôte de Prefs.ALLOWED_HOSTS, port par défaut) ? Rien d'autre n'est accepté. */
    static boolean isAllowedServer(String server) {
        if (server == null) return false;
        String v = server.trim();
        if (v.isEmpty()) return true; // vide : serveur par défaut
        if (!v.startsWith("http")) v = "https://" + v;
        try {
            java.net.URI u = new java.net.URI(v);
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null || u.getUserInfo() != null) return false;
            if (u.getPort() != -1 && u.getPort() != 443) return false;
            for (String h : Prefs.ALLOWED_HOSTS) if (h.equalsIgnoreCase(u.getHost())) return true;
        } catch (java.net.URISyntaxException e) {
            return false;
        }
        return false;
    }

    static final String FOREIGN_SERVER = "Ce code vient d'un serveur inconnu : seul le serveur MDM de Zedeka est accepté. Demandez un nouveau code à votre service informatique.";

    static EnrollLink parse(String raw, String fallbackServer) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty()) return null;
        try {
            if (s.startsWith("{")) {
                JSONObject o = new JSONObject(s);
                String t = o.optString("token", o.optString("enrollment_token", ""));
                return t.isEmpty() ? null : new EnrollLink(o.optString("server", fallbackServer), t);
            }
            if (s.startsWith("zedekamdm:") || s.startsWith("https://") || s.startsWith("http://")) {
                Uri u = Uri.parse(s);
                String t = u.getQueryParameter("t");
                if (t == null || t.isEmpty()) return null;
                String server = u.getQueryParameter("server");
                if (server == null && u.getScheme() != null && u.getScheme().startsWith("http"))
                    server = u.getScheme() + "://" + u.getAuthority();
                return new EnrollLink(server == null ? fallbackServer : server, t);
            }
        } catch (Exception ignored) {
            return null;
        }
        String t = s.replaceAll("[^A-Za-z0-9_-]", "");
        return t.isEmpty() ? null : new EnrollLink(fallbackServer, t);
    }
}
