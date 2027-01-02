package com.zedeka.montre;

import android.content.Context;
import android.content.SharedPreferences;

/** Réglages gardés sur la montre : adresse du serveur, jeton de la montre, noms affichés. */
final class Prefs {
    /** Cloud Zedeka. Un restaurant avec un serveur local peut mettre son adresse (ex. http://192.168.1.10:8080). */
    static final String DEFAULT_SERVER = "https://zedeka.poinderecharge.com";

    private final SharedPreferences p;

    Prefs(Context c) {
        p = c.getApplicationContext().getSharedPreferences("montre", Context.MODE_PRIVATE);
    }

    String server() { return p.getString("server", DEFAULT_SERVER); }
    void server(String s) { p.edit().putString("server", s).apply(); }

    String token() { return p.getString("token", null); }
    boolean paired() { return token() != null; }

    void paired(String token, String watchName, String restaurantName) {
        p.edit().putString("token", token).putString("watchName", watchName).putString("restaurantName", restaurantName).apply();
    }

    void forget() { p.edit().remove("token").remove("watchName").remove("watchNumber").remove("restaurantName").remove("waiter").apply(); }

    /**
     * Numéro Zedeka de la montre (2 janvier 2027) : la montre affiche « N° 12 » au lieu du prénom du serveur.
     * 0 : montre sans numéro (ancien serveur), on garde le prénom.
     */
    int watchNumber() { return p.getInt("watchNumber", 0); }
    void watch(String name, int number) { p.edit().putString("watchName", name).putInt("watchNumber", number).apply(); }

    /** Ce qui s'affiche en haut de l'écran : le numéro de la montre, sinon le prénom du serveur. */
    String who() {
        if (watchNumber() > 0) return "N° " + watchNumber() + (waiter() == null ? " · en attente" : "");
        String w = waiter();
        return w != null ? w.split(" ")[0] : "Montre en attente";
    }

    String restaurantName() { return p.getString("restaurantName", ""); }
    String waiter() { return p.getString("waiter", null); }
    void waiter(String name) { p.edit().putString("waiter", name).apply(); }

    /** « En service » : la montre lit les appels en arrière-plan et vibre (coupé avec « Fin de service »). */
    boolean onDuty() { return p.getBoolean("onDuty", true); }
    void onDuty(boolean on) { p.edit().putBoolean("onDuty", on).apply(); }

    /** Mode kiosque (Kiosk.java) : actif par défaut, le gérant peut le couper. */
    boolean kiosk() { return p.getBoolean("kiosk", true); }
    void kiosk(boolean on) { p.edit().putBoolean("kiosk", on).apply(); }

    /** Écran : 0 = toujours allumé ; 15, 30 ou 60 = secondes sans toucher avant la veille (un appel le rallume). */
    int screenDelay() { return p.getInt("screenDelay", 0); }
    void screenDelay(int seconds) { p.edit().putInt("screenDelay", seconds).apply(); }
}
