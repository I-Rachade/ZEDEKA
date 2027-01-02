package com.zedeka.ecran;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// Rouvre l'écran après une coupure de courant ou une mise à jour de l'appli. Android 10 et plus ne le permet que si
// l'appli est l'appli d'accueil ou propriétaire de l'appareil : dans ces deux cas, elle revient seule de toute façon.
public class Demarrage extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String a = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        try {
            Intent i = new Intent(context, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(i);
        } catch (Exception ignored) {}
    }
}
