package com.zedeka.montre;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Montre redémarrée ou appli mise à jour : le service reprend si la montre était en service, et Zedeka Service
 * s'ouvre tout seul quand la montre est appairée en mode kiosque (aucune autre appli au démarrage).
 * Android 10 et plus n'autorise cette ouverture que si Zedeka est propriétaire de la montre (dpm set-device-owner)
 * ou son écran d'accueil par défaut : dans ces deux cas, c'est de toute façon Zedeka qui s'affiche au démarrage.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        WatchService.start(context);
        Prefs prefs = new Prefs(context);
        if (!prefs.paired() || !prefs.kiosk()) return;
        try {
            context.startActivity(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP));
        } catch (RuntimeException ignored) {
            // ouverture refusée par Android : l'écran d'accueil (Zedeka s'il est choisi) prend le relais
        }
    }
}
