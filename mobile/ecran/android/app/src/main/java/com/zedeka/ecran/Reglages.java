package com.zedeka.ecran;

import android.content.Context;
import android.content.SharedPreferences;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.regex.Pattern;

// Ce que l'appareil garde : l'écran choisi au premier lancement et le code de sortie du mode kiosque.
final class Reglages {
    static final String SITE = "https://zedeka.poinderecharge.com";
    static final String CHOIX = "https://localhost/";
    // Chemin d'un écran sur le site : /ecran, /ecran-technique, /ecran?vue=carte&son=0… Rien d'autre (pas d'autre site).
    private static final Pattern CHEMIN = Pattern.compile("^/[a-z0-9][a-z0-9/\\-]*(\\?[A-Za-z0-9=&_\\-]*)?$");

    private Reglages() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("zedeka_ecran", Context.MODE_PRIVATE);
    }

    static boolean cheminValide(String chemin) {
        return chemin != null && chemin.length() <= 200 && CHEMIN.matcher(chemin).matches();
    }

    static String chemin(Context c) {
        String v = prefs(c).getString("chemin", null);
        return cheminValide(v) ? v : null;
    }

    static String nom(Context c) {
        return prefs(c).getString("nom", null);
    }

    static void choisir(Context c, String chemin, String nom) {
        prefs(c).edit().putString("chemin", chemin).putString("nom", nom).apply();
    }

    static void oublier(Context c) {
        prefs(c).edit().remove("chemin").remove("nom").apply();
    }

    // Adresse à ouvrir : l'écran choisi, sinon la page de choix (dans l'appli).
    static String adresse(Context c) {
        String ch = chemin(c);
        return ch == null ? CHOIX : SITE + ch;
    }

    static boolean aUnCode(Context c) {
        return prefs(c).getString("code", null) != null;
    }

    static void definirCode(Context c, String code) {
        prefs(c).edit().putString("code", empreinte(code)).apply();
    }

    static boolean codeJuste(Context c, String code) {
        String attendu = prefs(c).getString("code", null);
        return attendu != null && attendu.equals(empreinte(code));
    }

    private static String empreinte(String code) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(("zedeka-ecran:" + code).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : h) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return code;
        }
    }
}
